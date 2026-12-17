# Building the iOS app

How to build Sereus Chat for iOS on a Mac: for the simulator, for a device, and for TestFlight
and the App Store. The app is `apps/mobile` (React Native 0.89). Its bundle identifier is
`org.sereus.chat`.

## What you need

- **macOS with Xcode 16.4 or later**, plus its command-line tools (`xcode-select --install`). Xcode
  16.2 also builds, with one extra setting (see [Problems](#problems)).
- **Node 22.11 or later**, with Yarn through Corepack: `corepack enable`.
- **Ruby with Bundler.** macOS's own Ruby (2.6) is what `Gemfile.lock` was resolved on. Bundler
  installs fastlane and CocoaPods into `apps/mobile/vendor/bundle`, so nothing goes into the
  system gems.
- **For device and store builds:** an Apple Developer account in the team that owns
  `org.sereus.chat`.

## First setup, and after pulling changes

From the repository root:

```sh
yarn install                          # the workspace packages (core, resources, strand-drive)
cd apps/mobile
yarn install                          # the app: it has its own lockfile, not a workspace member
yarn core:build                       # builds the shared packages the app imports
bundle install --path vendor/bundle   # fastlane and CocoaPods
cd ios
LANG=en_US.UTF-8 bundle exec pod install
```

Run the same steps again after a pull that changes a `package.json`, a `yarn.lock`, the `Podfile`
or the Gemfile. `pod install` needs a UTF-8 locale: without one it fails with "Unicode
Normalization not appropriate for ASCII-8BIT".

`yarn install` also applies the patches in `apps/mobile/.yarn/patches/`. These are small fixes to
third-party libraries that have not caught up with React Native 0.89. They are applied
automatically; `docs/STATUS.md` says what each one is for.

## Simulator

- **Develop with live reload:** `yarn start` in `apps/mobile` (Metro), then `yarn ios` in another
  terminal. This is a Debug build that loads its JavaScript from Metro.
- **Check that it compiles:** `yarn build:ios:sim`. This is an unsigned Debug build with no Apple
  account needed. It only compiles: an unsigned app cannot use the keychain, so it does not run
  past startup.
- **A self-contained build that runs** (JavaScript bundled in, no Metro), for testing on a
  simulator:

  ```sh
  cd apps/mobile/ios
  LANG=en_US.UTF-8 xcodebuild -workspace mobile.xcworkspace -scheme mobile \
    -configuration Release -sdk iphonesimulator \
    -destination 'id=<simulator UDID>' -derivedDataPath build/sim \
    CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM= PROVISIONING_PROFILE_SPECIFIER= \
    build
  xcrun simctl install <simulator UDID> build/sim/Build/Products/Release-iphonesimulator/chat.app
  ```

  `CODE_SIGN_IDENTITY=-` signs ad hoc, which is enough for the keychain on a simulator.
  `xcrun simctl list devices available` lists the UDIDs.

## Device and store builds

Signed builds use fastlane (`apps/mobile/ios/fastlane/Fastfile`) with automatic signing. Your
Apple account and team are read from the environment, so no credentials live in the repository:

```sh
export SEREUS_IOS_TEAM_ID=ABCDE12345            # the team's 10-character ID (developer.apple.com → Membership)
export SEREUS_IOS_APPLE_ID=you@example.com      # your Apple Developer account
```

- **An `.ipa` to install or upload by hand:** `yarn build:ios:ipa` (from `apps/mobile`). It is
  written to `apps/mobile/ios/build/mobile.ipa`. `SEREUS_IOS_EXPORT_METHOD` picks the export
  method: `app-store` (the default), `ad-hoc` or `development`. Upload with Transporter or from
  Xcode's Organizer.
- **Straight to TestFlight:** `yarn build:ios:beta`. This needs an App Store Connect API key:

  ```sh
  export ASC_KEY_ID=...          # App Store Connect → Users and Access → Integrations → Keys
  export ASC_ISSUER_ID=...
  export ASC_KEY_FILEPATH=/path/to/AuthKey_XXXXXXXXXX.p8
  ```

  The upload does not wait for Apple's processing. The build appears in App Store Connect
  under TestFlight a few minutes later.

**Before every upload,** raise the build number. Apple refuses a build number it has already
seen for the same version. Both numbers are in the Xcode target (mobile → General → Identity), or
in `project.pbxproj` as `MARKETING_VERSION` (the version people see, now 1.0) and
`CURRENT_PROJECT_VERSION` (the build number, now 1).

**The first time:** the app record for `org.sereus.chat` must exist in App Store Connect before
anything can be uploaded to it, and Xcode must be signed in to an account in the team (Xcode →
Settings → Accounts) so that automatic signing can create the certificates and profiles.

## Invitation links

- **`chat://invite/…`** links open the app with no setup. The URL scheme is in `Info.plist`.
- **`https://sereus.org/chat/invite/…`** links (Universal Links) also need both of these:
  - the Associated Domains entitlement in the target. `mobile/mobile.entitlements` declares
    `applinks:sereus.org`, but check that it is wired in: target → Signing & Capabilities →
    Associated Domains, or Build Settings → Code Signing Entitlements;
  - chat's entry in `https://sereus.org/.well-known/apple-app-site-association`, with the team
    ID that signs the build. `site/publish.sh` merges it.

## Building on GitHub instead

The repository's **Build iOS** workflow (`.github/workflows/build-ios.yml`) runs the unsigned
simulator build on GitHub's Macs. It runs only when someone starts it: Actions → Build iOS → Run
workflow. It checks that the app compiles. It does not sign or upload anything.

## Problems

- **Xcode older than 16.4** fails in NitroModules (a C++ standard library error). Build with a
  higher minimum iOS version: add `IPHONEOS_DEPLOYMENT_TARGET=16.0` to the `xcodebuild` command.
  Updating Xcode removes the need.
- **`pod install` fails with an encoding error:** run it with `LANG=en_US.UTF-8`.
- **The simulator asks "Open in …?" when a link opens the app:** that is iOS's normal question
  for a link the app opens itself. Tap Open.
- **A build behaves like old code:** delete `apps/mobile/ios/build` and Xcode's DerivedData for
  the project, run `yarn core:build`, and build again.
