/**
 * Diagnostics — dev-only. Runs stack checks inside React Native.
 *
 * Not a user-facing screen and not specified by any story: it exists so a
 * question we would otherwise answer by rebuilding the app can be answered by
 * tapping a row. Reachable only under `__DEV__`, from Settings.
 *
 * The first check is the RN half of an A/B against `test/stack/found-strand.mjs`,
 * which founds the same strand in Node in ~0.2 s. Identical logic, one variable:
 * the runtime.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, ActivityIndicator, Switch } from 'react-native';
import { cadreService, type SendMode } from '../host/CadreService';
import { runFoundStrandCheck } from '../diagnostics/found-strand-check';
import type { CheckResult } from '../diagnostics/found-strand-check';
import { runCryptoCost, runSocketFrameCost } from '@chat/core/diagnostics';
import { runTwoPartyCheck } from '../diagnostics/two-party-check';
import type { TwoPartyResult } from '../diagnostics/two-party-check';
import { orThrow, useModel } from '../data/bind';
import { SectionHeader } from '../components';
import { useTheme, typography, spacing, radius } from '../theme';

type Variant = { label: string; strandFilter: 'all' | 'sAppId'; note: string };

/* Two configurations, because `strandFilter` is one of the few remaining
   differences between our CadreService and both the sereus reference app and the
   Node harness. Cheap to test, so worth being able to. */
const VARIANTS: Variant[] = [
  { label: 'Found a strand', strandFilter: 'all', note: 'matches the Node harness and the reference app' },
  { label: 'Found a strand (sAppId filter)', strandFilter: 'sAppId', note: 'matches what our CadreService passes' },
];

const TIMEOUT_MS = 10 * 60 * 1000;

export default function Diagnostics() {
  const model = useModel();
  const theme = useTheme();
  const [running, setRunning] = useState<string | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [twoParty, setTwoParty] = useState<TwoPartyResult | null>(null);
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);

  // How writes are acknowledged: the one switch for timing the stack on a phone.
  const [sendMode, setSendModeState] = useState<SendMode>(cadreService.sendMode);
  const [sendModeError, setSendModeError] = useState<string | null>(null);
  useEffect(() => { void cadreService.loadSendMode().then(setSendModeState); }, []);
  const toggleSendMode = useCallback(async (wait: boolean) => {
    setSendModeError(null);
    try {
      await cadreService.setSendMode(wait ? 'online' : 'offline');
      setSendModeState(cadreService.sendMode);
    } catch (err) {
      setSendModeError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const run = useCallback(async (v: Variant) => {
    setRunning(v.label);
    setResult(null);
    setTwoParty(null);
    setLines([`Running "${v.label}" — this can take minutes; leave the screen open.`]);
    try {
      const r = await runFoundStrandCheck({
        timeoutMs: TIMEOUT_MS,
        strandFilter: v.strandFilter,
        onProgress: line => setLines(prev => [...prev, line]),
      });
      setResult(r);
    } catch (err) {
      setLines(prev => [...prev, `harness error: ${err instanceof Error ? err.message : String(err)}`]);
    } finally {
      setRunning(null);
    }
  }, []);

  /**
   * Where the seconds go. Prints per-operation costs for the primitives a dial
   * and a frame actually pay for, so they can be set beside the Node figures
   * from `test/stack/handshake-cost.mjs`. The ratio is the finding, not the
   * absolute numbers.
   */
  const runCost = useCallback(async () => {
    setRunning('Handshake + frame cost');
    setResult(null);
    setTwoParty(null);
    setLines(['Measuring crypto primitives — no network, no strand…']);
    try {
      const report = await runCryptoCost(l => setLines(p => [...p, l]));
      for (const m of report.measurements) {
        setLines(p => [...p,
          `${m.label}: ${m.msPerOp.toFixed(3)} ms/op (n=${m.iterations})` +
          (m.implication ? `  → ${m.implication}` : ''),
        ]);
      }
      for (const n of report.notes) setLines(p => [...p, n]);

      // The non-crypto half needs a relay to talk to; skip cleanly without one
      // rather than failing the whole run.
      const { relayAddrs } = orThrow(await model.prefs.get());
      const relay = relayAddrs?.[0];
      const m = relay ? /\/ip4\/([^/]+)\/tcp\/(\d+)\/ws/.exec(relay) : null;
      if (!m) {
        setLines(p => [...p, 'No /ws relay configured — skipping WebSocket.send timing.']);
      } else {
        const frame = await runSocketFrameCost(`ws://${m[1]}:${m[2]}`, 200,
          l => setLines(p => [...p, l]));
        setLines(p => [...p,
          `${frame.label}: ${frame.msPerOp.toFixed(3)} ms/op (n=${frame.iterations})` +
          (frame.implication ? `  → ${frame.implication}` : ''),
        ]);
      }
      setLines(p => [...p, 'Compare with: node test/stack/handshake-cost.mjs']);
    } catch (err) {
      setLines(p => [...p, `failed: ${err instanceof Error ? err.message : String(err)}`]);
    } finally {
      setRunning(null);
    }
  }, [model]);

  /**
   * Both sides of a two-party strand, inside this one process.
   *
   * Two phones on the same relay never converge (Optimystic#23); two Node
   * processes on two machines do. This is the experiment that separates those:
   * same runtime, no second device, no topology to blame. A failure here is the
   * reproduction the issue needs; a pass moves the fault to whatever happens
   * BETWEEN two devices.
   */
  const runTwoParty = useCallback(async () => {
    setRunning('Two parties, one process');
    setResult(null);
    setTwoParty(null);
    setLines(['Starting two parties — this takes minutes; leave the screen open.']);
    try {
      const r = await runTwoPartyCheck({
        timeoutMs: TIMEOUT_MS,
        onProgress: line => setLines(p => [...p, line]),
      });
      setTwoParty(r);
    } catch (err) {
      setLines(p => [...p, `harness error: ${err instanceof Error ? err.message : String(err)}`]);
    } finally {
      setRunning(null);
    }
  }, []);

  return (
    <ScrollView
      ref={scroller}
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.content}
      onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: true })}
    >
      <SectionHeader label="Sending" />
      <View style={[styles.row, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}>
        <View style={styles.flex1}>
          <Text style={[typography.body, styles.rowTitle, { color: theme.textPrimary }]}>
            Wait for the others on every send
          </Text>
          <Text style={[typography.small, { color: theme.textMuted }]}>
            {sendMode === 'online'
              ? 'On: a send returns once the other members take it — the stack’s real cost.'
              : 'Off (normal): a send returns once saved on this phone and is delivered in the background.'}
          </Text>
          {sendModeError ? <Text style={[typography.small, { color: theme.danger }]}>{sendModeError}</Text> : null}
        </View>
        <Switch testID="send-mode" value={sendMode === 'online'} onValueChange={v => { void toggleSendMode(v); }} />
      </View>

      <SectionHeader label="Stack checks" />
      <Text style={[typography.small, styles.blurb, { color: theme.textMuted }]}>
        Each runs on its own throwaway node and its own databases, so nothing here touches your
        strands. The app’s own strand work keeps running while a check does, and competes for the
        same processor — so read a slow result as an upper bound, not a measurement.
      </Text>

      {VARIANTS.map(v => (
        <Pressable
          key={v.label}
          disabled={running !== null}
          onPress={() => run(v)}
          style={[
            styles.row,
            { borderColor: theme.border, backgroundColor: theme.surfaceAlt },
            running !== null && styles.dim,
          ]}
        >
          <View style={styles.flex1}>
            <Text style={[typography.body, styles.rowTitle, { color: theme.textPrimary }]}>{v.label}</Text>
            <Text style={[typography.small, { color: theme.textMuted }]}>{v.note}</Text>
          </View>
          {running === v.label ? <ActivityIndicator /> : null}
        </Pressable>
      ))}

      <Pressable
        disabled={running !== null}
        onPress={runCost}
        style={[
          styles.row,
          { borderColor: theme.border, backgroundColor: theme.surfaceAlt },
          running !== null && styles.dim,
        ]}
      >
        <View style={styles.flex1}>
          <Text style={[typography.body, styles.rowTitle, { color: theme.textPrimary }]}>
            Handshake + frame cost
          </Text>
          <Text style={[typography.small, { color: theme.textMuted }]}>
            why a dial here takes seconds and milliseconds in Node
          </Text>
        </View>
        {running === 'Handshake + frame cost' ? <ActivityIndicator /> : null}
      </Pressable>

      <Pressable
        disabled={running !== null}
        onPress={runTwoParty}
        style={[
          styles.row,
          { borderColor: theme.border, backgroundColor: theme.surfaceAlt },
          running !== null && styles.dim,
        ]}
      >
        <View style={styles.flex1}>
          <Text style={[typography.body, styles.rowTitle, { color: theme.textPrimary }]}>
            Two parties, one process
          </Text>
          <Text style={[typography.small, { color: theme.textMuted }]}>
            can this device replicate with itself? needs a relay
          </Text>
        </View>
        {running === 'Two parties, one process' ? <ActivityIndicator /> : null}
      </Pressable>

      {twoParty ? (
        <View
          style={[
            styles.verdict,
            { borderColor: twoParty.ok ? theme.accent : theme.border, backgroundColor: theme.surfaceAlt },
          ]}
        >
          <Text style={[typography.title, { color: theme.textPrimary }]}>
            {twoParty.ok ? 'Both parties converged' : 'Did not converge'}
          </Text>
          <Text style={[typography.body, { color: theme.textMuted }]}>{twoParty.detail}</Text>
          <Text style={[typography.small, styles.compare, { color: theme.textSecondary }]}>
            The same two parties in Node converge in seconds, on one machine or on two —
            see test/stack/two-party-formation.mjs.
          </Text>
        </View>
      ) : null}

      {result ? (
        <View
          style={[
            styles.verdict,
            { borderColor: result.converged ? theme.accent : theme.border, backgroundColor: theme.surfaceAlt },
          ]}
        >
          <Text style={[typography.title, { color: theme.textPrimary }]}>
            {result.converged ? 'Converged' : 'Did not converge'}
          </Text>
          <Text style={[typography.body, { color: theme.textMuted }]}>{result.detail}</Text>
          <Text style={[typography.small, styles.compare, { color: theme.textSecondary }]}>
            The same founding in Node takes about 0.2s — see test/stack/found-strand.mjs.
          </Text>
        </View>
      ) : null}

      {lines.length ? (
        <>
          <SectionHeader label="Trace" />
          <View style={[styles.trace, { borderColor: theme.border }]}>
            {lines.map((l, i) => (
              <Text key={i} style={[styles.mono, { color: theme.textMuted }]}>{l}</Text>
            ))}
          </View>
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing[3], gap: spacing[2] },
  blurb: { lineHeight: 18 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.card, padding: spacing[3],
  },
  rowTitle: { fontWeight: '600' },
  flex1: { flex: 1 },
  dim: { opacity: 0.5 },
  verdict: {
    borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.card,
    padding: spacing[3], gap: spacing[1],
  },
  compare: { paddingTop: spacing[1] },
  trace: {
    borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.card, padding: spacing[2],
  },
  mono: { fontFamily: 'monospace', fontSize: 11, lineHeight: 16 },
});
