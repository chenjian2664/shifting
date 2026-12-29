# App Store listing

Text and answers for Shifting for iPhone in App Store Connect. Keep them in
step with the app.

The screenshots in `screenshots/` are 1206 × 2622 (6.3-inch iPhone 17 Pro), the
size App Store Connect's iPhone slot asks for, taken from the sample data with
the status bar set to 9:41 and saved without an alpha channel. The app's own
clock says 9:41, too: `SIMCTL_CHILD_TZ=GMT-0150 xcrun simctl launch` moves it by
that many hours and minutes. Upload them in file order.

## App information

| Field | Value |
| --- | --- |
| Name | Shifting Labs (the home screen shows Shifting; another app has the store name) |
| Subtitle | Your Mac's PRs and agents |
| Bundle ID | `io.github.shifting-labs.shifting.iphone` |
| Primary category | Developer Tools |
| Secondary category | Productivity |
| Price | Free |
| Privacy policy URL | https://shiftingcode.com/privacy.html |
| Support URL | https://github.com/shifting-labs/shifting/issues |
| Marketing URL | https://shiftingcode.com/ |
| Copyright | 2026 Shifting Labs |

Availability: every country and region except China mainland, iPhone only. Leave
Apple silicon Macs and Apple Vision Pro off; the app isn't tested there, and the
Mac app ships separately. China mainland needs an ICP filing number, an AIGC
declaration, and a security assessment in App Compliance before it can be added.

## Promotional text

Chat with the people you code with, answer your agents' questions, and review
pull requests from your iPhone while Shifting works on your Macs.

## Description

Shifting for iPhone keeps your Mac's coding work moving when you're away from
your desk.

Shifting is a free, open-source Mac app for pull requests and coding agents.
Pair this iPhone with Shifting on your Macs, then:

• Talk to the Assistant on any of your Macs, typing or holding to talk
• See what needs you, what's running, what got done and what to start next
• Answer an agent's question or approve a command from a notification
• Start, guide, follow up on, or stop tasks
• Read pull requests with their checks, discussion, and diffs
• Approve, merge, or close pull requests on GitHub or GitLab
• Ask your Mac for a private review of all commits or a chosen range
• Reach a Mac on the same Wi-Fi directly, so taps show results right away

Chat with the people you code with:

• Write to a friend or a group, with a topic for each pull request
• See a pull request, its checks, and a review comment right in the chat
• Let the others see how far your agent or your review is
• Send pictures and files, reply in threads, react, pin, and search
• Keep notes, pictures, and files in a memo that only your own devices can open
• Block or report anyone; pictures and offensive words from people who aren't
  your friends stay covered until you show them

Chats are off until you turn them on in Shifting on your Mac. They are by invite
for now.

Private by design: requests go directly to your Mac on the same Wi-Fi, or
through your own private iCloud database. Pull requests load straight from
GitHub or GitLab with your own token. Shifting collects nothing unless you turn
on its online service. Then what your own devices tell each other passes through
it locked, and it keeps your chats for 3 months.

Requires Shifting for Mac, free at shiftingcode.com, and the
same iCloud account on your iPhone and Macs. To look around first, open
Settings and tap Explore with sample data.

## Keywords

pull request,code review,coding agent,developer,git,merge,remote,tasks,chat,companion

## What's new

Chats: write to the people you code with, alone or in a group.

• A pull request, its checks, and a review comment show right in the chat, and a
  group has a topic for each pull request
• Have a review comment fixed from the chat, or resolve it there, and let the
  others see how far your agent or your review is
• Send pictures and files, reply in threads, react, pin, and search
• Memo: notes, pictures, and files that only your own devices can open
• Block or report anyone; pictures and offensive words from people who aren't
  your friends stay covered until you show them

Turn Chats on in Shifting 0.7 or later on your Mac. They are by invite for now.

Also new: safer notifications, and fixes throughout.

## App Review information

Sign-in required: No.

Notes:

Shifting for iPhone is a companion to Shifting for Mac, a free, open-source
desktop app (https://github.com/shifting-labs/shifting). It has no sign-up and no
accounts of its own. To see every screen without a Mac, open Settings and tap
"Explore with sample data". Actions in the sample show "Sample data · nothing was
sent". The button at the bottom left opens Assistant, Chats, Work, and Settings.

• Assistant: Home's Up front card has Decide, Today, and Finished. Swipe a
  card sideways to set it aside, or swipe beside the cards to change tabs.
• Work › Pull requests › #142: checks, the discussion with review comments and
  findings as cards, and the Review button, which asks the Mac for a private
  review.
• Settings: Studio Mac is on the Wi-Fi link and Travel Mac on iCloud. Tap a Mac
  to see how the phone reaches it.

Chats are messages between people who work on the same code. Everything named
here is in the sample data:

• Turning it on: only in Shifting for Mac. There the person makes an account on
  our website, with GitHub and an invite code, and this iPhone follows its Mac.
  The account is deleted there, too, with all its chats. Nothing is sold.
• Who can write: only people with an account on the same server. A stranger's
  first message waits under Requests until the person accepts it. Settings ›
  Chat › Who can message you narrows that to people who share a repository, or
  to friends.
• Filter: Settings › Chat › Cover pictures and offensive messages is on from the
  start. Pictures, slurs, and sexual words from people who aren't friends stay
  covered until the person taps Show, and such words stay out of notifications.
• Report: touch and hold a message and tap Report message, or tap ⋯ in a chat
  and Report. An admin gets the message with up to 5 before it, and can delete
  it and suspend whoever wrote it.
• Block: tap ⋯ in a chat and Block. Settings › Chat › Blocked lists everyone
  blocked, each with Unblock.
• Rules and contact: Settings › Chat › Rules. Sexual content of any kind is
  against them. Email the admins writes to us, on our server to
  support@shiftingcode.com.
• Pictures and files: the + in the message box. The app gets only the photos
  that the person picks, and asks for the camera only after a tap on Camera.
• Memo, the first row in Chats: the person's own devices seal what's in it, so
  our server can't open it.

To try Chats with an account of your own, on a Mac with Shifting, register at
https://cloud.shiftingcode.com/register with this invite code: [a new one. It's
filled in when submitting, never here.]

With a real Mac, the phone pairs using a six-digit code shown on the Mac, then
both use the user's own private iCloud database (CloudKit). Pull requests load
from GitHub or GitLab with a personal access token the user adds in Settings; it
stays in the Keychain. Notifications carry only the Mac and the kind, such as
"Travel Mac · Approval"; on an unlocked phone a notification service extension
adds what happened, read from the Mac's signed status in the user's iCloud. One
for a chat says who wrote and in which group, and shows the message only if the
person turned on Show message text. One about work someone shows there says what
came of it, such as "Fixed your comment and pushed 1 commit to #42". The
microphone and speech recognition are used only for on-device dictation while
the user holds the message to talk; dictated text sends after a 3-second
countdown the user can cancel or edit.

Local Network: right after pairing, the app explains the same-Wi-Fi link
("Faster on the same Wi-Fi"), and iOS asks for Local Network access only if the
user taps Continue. The app looks for Shifting Macs with the Bonjour service
`_shifting._tcp` and connects only to the user's paired Macs, over TLS 1.3.
With Not now, or with access off, everything still works through iCloud. Sample
data never asks.

## App Privacy

Without the online service, nothing reaches the developer: work stays on the
user's devices and in their own iCloud, and goes directly to the GitHub or GitLab
account they sign in to. App Store Connect asks about the app as a whole, so the
answers are what the service keeps of the people who turn it on. Each is **used
for App Functionality**, **linked to the user**, and **not used for tracking**:

| Data type | What it is |
| --- | --- |
| Contacts | Whom someone has as a friend in Chats |
| Emails or Text Messages | Chat messages |
| Photos or Videos | The ones sent in chats |
| Customer Support | A reported message, with up to 5 before it |
| Other User Content | Other files sent in chats, reactions, names of groups, and how far work on a pull request is where someone shows it |
| User ID | The account's number and GitHub username |
| Device ID | The iPhone's number at the server and its address for notifications |
| Other Usage Data | When the app connects, how much it sends, and which messages were read |

What a person's own devices tell each other, and the memo, are sealed before they
leave the device. The server can't open them, so they aren't collected. The words
someone searches chats for are used for that search only and aren't kept.

`PrivacyInfo.xcprivacy` lists the same types. Before submitting, check that the
privacy policy page leads to what the service keeps.

## Age rating

| Question | Answer |
| --- | --- |
| Messaging and Chat | Yes |
| User-Generated Content | Yes |
| Parental Controls, Age Assurance | No |
| Unrestricted Web Access | No; links open in Safari |
| Social Media, Shared Location, Advertising | No |
| Everything else | None or No |

The expected rating is 4+, 12 in Brazil, and All in Korea.

## Export compliance

The app's Info.plist sets `ITSAppUsesNonExemptEncryption` to `NO`. Answer App
Store Connect's encryption questions from what the app uses, all of it to
protect the user's own data and sign-ins:

• From iOS: HTTPS to GitHub, GitLab, iCloud, and the online service; TLS 1.3 for the same-Wi-Fi
  link to a paired Mac; P-256 signatures that prove which device sent a
  request; AES-GCM to seal the pairing details; and P-256 key agreement with
  AES-GCM to seal a sign-in passed from the Mac, what the user's own devices
  tell each other through a server, and the memo.
• From the bundled open-source swift-crypto library (BoringSSL), not iOS:
  SPAKE2, a standard exchange that turns the six-digit pairing code into a
  shared key.
