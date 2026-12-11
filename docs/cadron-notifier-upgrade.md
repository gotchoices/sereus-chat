# Running the notifier on a cadre-host machine before it is released

Until a sereus release includes `@serfab/cadre-notifier`, a cadre-host machine gets it from two tarballs built from the `ser/sereus` clone's `notifier` branch. Everything else stays at the npm release (2.3.0), because the branch changes nothing else that cadre-host runs.

With the notifier installed, cadre-host loads it on every node it runs. A node does nothing with it until a person in that node's cadre turns notices on in their app.

## 1. Build the tarballs (on the development machine)

```sh
cd ~/share/devel/ser/sereus && git checkout notifier && git pull
cd ../chat && bash scripts/pack-cadron.sh
```

This writes `.local-packages/cadron/serfab-cadre-host.tgz` and `serfab-cadre-notifier.tgz`, and records the sereus commit they came from in `.local-packages/cadron/SOURCE`.

## 2. Copy them to the machine

```sh
ssh <user>@<host> mkdir -p cadre-host/local
scp .local-packages/cadron/serfab-cadre-*.tgz <user>@<host>:cadre-host/local/
```

`cadre-host` here is the folder cadre-host was installed in: the one holding its `package.json` and `node_modules`.

## 3. Install them (on the machine, as the user cadre-host runs as)

```sh
cd ~/cadre-host
npm install --no-audit --no-fund ./local/serfab-cadre-notifier.tgz ./local/serfab-cadre-host.tgz
```

`package.json` now names the two tarballs (`file:local/…`). Keep `local/`: a later `npm install` reads them from there.

## 4. Clear a node's own extension list, where one was set

If a node was given its own list of extension packages (with `PUT /api/hosted-nodes/<id>/extensions`), it keeps running that list instead of the default. To put it back on the default:

```sh
curl -s -X PUT -H 'content-type: application/json' -d '{"extensions":null}' \
  http://127.0.0.1:8765/api/hosted-nodes/<node id>/extensions
```

`GET http://127.0.0.1:8765/api/hosted-nodes` shows which nodes have an `extensions` list of their own.

## 5. Restart cadre-host

```sh
systemctl --user restart cadre-host
```

This restarts every node the machine runs. Each comes back with the same identity, addresses and ports within about half a minute, and the phones reconnect on their own.

## 6. Check

For each node's health port (`10000`, `10004`, …: the `--health-port` of its process):

```sh
curl -s http://127.0.0.1:<health port>/status | grep -o '"extensions":\[[^]]*\]'
```

Each should list `@serfab/cadre-notifier` with state `idle` (nobody in that cadre has turned notices on yet) or `active`. The node's log (`data/orchestrator/<node id>/node.log`) shows `✓ Loaded extension package …cadre-notifier/dist/node/index.js` at its start.

The notifier logs what it decides (sent, skipped and why) only with `DEBUG=sereus:cadre:node-extension-host` in cadre-host's environment. It logs failures to send as warnings always.

## Updating to a newer build

Repeat steps 1–3 and 5.

## Going back

```sh
cd ~/cadre-host
npm uninstall @serfab/cadre-notifier
npm install --no-audit --no-fund @serfab/cadre-host@2.3.0
systemctl --user restart cadre-host
```

## Once a sereus release includes the notifier

Install that release from npm, which brings the notifier with it, and remove the tarballs:

```sh
cd ~/cadre-host
npm uninstall @serfab/cadre-notifier
npm install --no-audit --no-fund @serfab/cadre-host@<version>
rm -r local
systemctl --user restart cadre-host
```
