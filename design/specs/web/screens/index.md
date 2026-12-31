# Web screens

Each follows the [mobile screen](../../mobile/screens/index.md) of the same name and its stories.
Only the differences are listed. Addresses are in [navigation](../navigation.md).

| Screen | Also relies on web stories | Differences |
|---|---|---|
| Welcome | 01, 02 | Web only. For a browser that is nobody's machine: add it to my machines (shows a code to scan or copy), or start here. Warns about private windows and in-app browsers, and refuses a browser that can't work, before anything else |
| StrandList | 03, 04 | Beside the open strand on a wide window |
| ChatInterface | 03, 04 | Enter sends, with a way to start a new line. Files can be dropped or pasted onto it; previewed before sending. A half-written message survives closing the tab |
| StrandDetail, StrandMedia, Drive | 04 | Files from and to the computer |
| MediaViewer | 04 | A dialog; saving downloads the file. Escape closes |
| MediaPicker | 04 | The computer's file chooser; the camera and recording only with the browser's permission |
| SearchInterface | | |
| InvitationGenerator | | The code is large enough to scan from the screen; copying the link is the main action |
| InvitationAcceptance | 02 | The phone's terms. Not built: telling someone who already has the app elsewhere that accepting here makes a new person (02 path C), which the browser cannot detect |
| QrScanner | | Not on web: links and codes are pasted, or opened by the device's camera app |
| Profile | | Part of Settings. The picture is kept in this browser, as the phone keeps its own |
| Settings | 01, 02, 03 | Per browser. Says once, while this is the person's only machine, what a second machine protects against. Forgetting the person in this browser (01 path E) |
| CadreManager | 01 | The browser is listed among the person's machines. Adding a browser or computer shows a code (QR and text); a server's code is pasted. Notices for this browser (story 44) |
| RelayOffer | | Refuses a plain ws:// address on an https page, saying why |
| VideoCallActive, VoiceCallOverlay | | Parked, as on mobile |
