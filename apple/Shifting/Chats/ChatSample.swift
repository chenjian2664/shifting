/*
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import Foundation
import ShiftingSync
import SwiftUI

/// Chats among made-up people, shown with the rest of the sample data.
enum ChatSample {
  private static let dana = GitHubUser(id: 1, login: "dana-lee")
  private static let kenji = GitHubUser(id: 2, login: "kenji-mori")
  private static let sam = GitHubUser(id: 3, login: "sam-reyes")
  private static let leo = GitHubUser(id: 4, login: "leo-brandt")
  private static let mira = GitHubUser(id: 5, login: "mira-okafor")
  private static let ana = GitHubUser(id: 6, login: "ana-silva")
  private static let priya = GitHubUser(id: 7, login: "priya-nair")
  private static let ads = GitHubUser(id: 8, login: "ads-example")
  private static let spam = GitHubUser(id: 9, login: "spam-example")

  private static func id(_ number: Int) -> UUID {
    UUID(uuidString: SampleData.id(number)) ?? UUID()
  }

  private static let withKenji = id(9001), general = id(9002), about482 = id(9003), about491 = id(9004), release = id(9005),
                     withMira = id(9006), withPriya = id(9007), memo = id(9008), group = id(9010), beforeTheCut = id(9104)

  private static let checklist = file(9601, "checklist-1.8.md", """
  # Release 1.8

  - [x] Cut the release
  - [x] Write the docs for retries
  - [ ] Tell the mirrors about the cap

  """)
  private static let nightly = file(9602, "nightly.log", """
  retries       4 of 4 passed
  mirrors       9 of 9 answered
  longest wait  30.0 s

  503           200, 400, 800 ms
  429           as the mirror says
  429, 3 h      30 s
  reset         starts over

  """)

  /// The memo as it stands for most, before its first note, or on an iPhone that has no key for the older ones yet.
  enum Memo {
    case filled, empty, locked
  }

  static func state(now: Date = .now, memo stands: Memo = .filled) -> ChatState {
    var state = ChatState()
    state.link = .connected
    state.caughtUp = true
    state.people = ChatPeople(privacy: ChatPrivacy(messages: .shared, requests: .anyone, findable: true, receipts: true, cover: true),
                              notifications: ChatNotifications(direct: true, mentions: true, groups: false, showText: false),
                              friends: [ChatPerson(github: kenji, shared: 3), ChatPerson(github: mira, shared: 2), ChatPerson(github: ana, shared: 1)],
                              incoming: [
                                ChatRequest(id: id(9201), person: ChatPerson(github: sam, shared: 2),
                                            note: "Hi! I maintain the S3 backend for harbor/mirror. Would love to sync on #470 before 1.8.", askedAt: ago(120, now)),
                                ChatRequest(id: id(9202), person: ChatPerson(github: leo, shared: 0),
                                            note: "Saw your talk on retry budgets. I have a question about the jitter part.", askedAt: ago(24 * 60, now)),
                              ], outgoing: [], blocked: [ChatPerson(github: ads, shared: 0), ChatPerson(github: spam, shared: 0)],
                              admins: [mira.id, dana.id], contact: "admins@example.com", room: ChatRoom(used: checklist.size, most: 300_000_000),
                              memo: .init(conversation: memo, github: dana), chatDays: 90)
    state.memoDevices = [.init(name: "Dana’s iPhone", kind: .phone, thisDevice: true, hasKeys: true), .init(name: "Studio Mac", kind: .mac, thisDevice: false, hasKeys: true)]
    state.groups[group] = ChatGroup(id: group, name: "harbor/mirror", general: general, people: [
      .init(github: mira, admin: true), .init(github: dana, admin: true), .init(github: kenji, admin: false), .init(github: sam, admin: false), .init(github: ana, admin: false),
      .init(github: leo, admin: false),
    ], muted: false, pinned: true)

    direct(withKenji, kenji, unread: 1, read: 9, pinned: true, in: &state, [
      message(9295, dana, "Do you know why the client has no backoff at all?", ago(25 * day, now)),
      message(9296, kenji, "Exponential backoff with no cap is how we got the 3 h outage in spring.", ago(21 * day, now)),
      message(9297, dana, "Pushed the first version. The backoff doubles from 200 ms.", ago(15 * day, now)),
      message(9298, kenji, "Ship the retry fix in 1.8", ago(8 * day, now)),
      message(9299, kenji, "", ago(8 * day - 2, now), replyTo: 9298, event: .pinned),
      message(9300, kenji, "Same as last week. Do we cap the wait anywhere?", ago(17 * 60 + 14, now)),
      message(9301, kenji, "One thing on the backoff before I approve:\nhttps://github.com/harbor/mirror/pull/482#discussion_r4821", ago(17 * 60, now)),
      message(9302, dana, "Capped at 30 s in the last push.", ago(16 * 60 + 40, now), replyTo: 9301, reactions: [.init(emoji: "👍", people: [kenji])]),
      message(9303, kenji, "Thanks, approved.", ago(16 * 60 + 20, now)),
      message(9304, kenji, "Can you look at harbor/mirror#491? Docs only.", ago(18, now)),
    ])
    pin([(9298, kenji), (9297, dana)], in: withKenji, of: &state, now)
    direct(withMira, mira, unread: 0, read: 1, in: &state, [message(9311, dana, "The mirror docs are live, thanks for the review.", ago(26 * 60, now))])
    direct(withPriya, priya, status: .request, unread: 1, read: 0, in: &state, [message(9321, priya, "Hi, is harbor/mirror#455 still open for someone new? I’d like to take it.", ago(20, now))])

    var kept = [
      message(9501, dana, "The Mac mini’s fan is loud when it builds. Clean it.", ago(6 * day, now)),
      message(9502, dana, "The cap is 30 s, and it comes from the mirror’s config:\n```\nwait = min(MAX_WAIT, BASE * 2 ** n)\n```", ago(day + 90, now)),
      message(9503, dana, "Read before the release: harbor/mirror#491", ago(150, now)),
      message(9504, dana, "", ago(40, now), files: [checklist]),
      message(9505, dana, "What to say on Thursday: start with the mirror that answered “come back tomorrow”.", ago(2, now)),
    ]
    if stands == .empty {
      kept = []
    } else if stands == .locked {
      for index in kept.indices {
        kept[index].sealed = "AQ=="
      }
    }
    add(ChatStanding(id: memo, status: .open, members: [.init(github: dana)], unread: 0, mentions: 0, muted: false), kept, to: &state)
    state.conversations[memo]?.isMemo = true
    if stands == .filled {
      pin([(9502, dana)], in: memo, of: &state, now)
    }

    let cut = ChatMessage(id: beforeTheCut, number: 6, change: 9, from: ana, text: "Before the cut:\nhttps://github.com/harbor/mirror/pull/482#discussion_r4822",
                          replies: .init(count: 2, lastNumber: 9, lastAt: ago(30, now), people: [kenji, mira]), sentAt: ago(50, now))
    topic(general, "General", unread: 0, last: 9, in: &state, [
      message(9398, ana, "Mirror status page: status.example.com. Check it before you open an issue about a slow download.", ago(20 * day, now)),
      message(9399, mira, "Ask in Release 1.8 before you merge anything this week.", ago(8 * day, now)),
      message(9401, sam, "Release 1.8 is cut tomorrow at 10:00 UTC. Anything still open?", ago(78, now), reactions: [.init(emoji: "👀", people: [mira, kenji, dana])]),
      message(9402, mira, "harbor/mirror#482 is merged. Only harbor/mirror#491 is left.", ago(75, now)),
      message(9403, leo, "mira-okafor", ago(69, now), event: .joined),
      cut,
      message(9405, kenji, "Full jitter goes on top of the backoff, not instead:\n```\nrandom(0, min(MAX_WAIT, BASE * 2 ** n))\n```", ago(46, now)),
    ])
    state.conversations[general]?.threads[beforeTheCut] = ChatThread(messages: [
      message(9406, mira, "I’d read it from the mirror config too.", ago(36, now), thread: true), message(9407, kenji, "@dana-lee can you take it?", ago(30, now), thread: true),
    ].enumerated().map { numbered($1, $0 + 8) }, whole: true)
    pin([(9401, sam), (9399, mira), (9398, dana)], in: general, of: &state, now)
    topic(about482, "harbor/mirror#482 Retry with a capped backoff", unread: 2, last: 3, in: &state, [
      message(9410, ana, "The backoff never resets after a success. Is that on purpose?", ago(12 * day, now)),
      message(9411, kenji, "Merged, so the retry fix is in 1.8. Thanks for the quick fix!", ago(200, now)),
      message(9412, ana, "The nightly run is green with it.", ago(190, now), files: [nightly]),
    ])
    topic(about491, "harbor/mirror#491 Document mirror timeouts and retries", unread: 0, last: 0, in: &state, [])
    topic(release, "Release 1.8", unread: 0, last: 1, in: &state, [message(9431, sam, "Notes are in the draft release.", ago(300, now))])
    return state
  }

  /// What GitHub would say about what they link.
  static func items(now: Date = .now) -> [String: HostingItem] {
    let hunk = "@@ -36,6 +36,8 @@ export async function pull(mirror: Mirror) {\n   const response = await request(mirror)\n-  await sleep(BASE)\n+  const wait = retryAfter(response)\n+  await sleep(wait)"
    func thread(_ id: String, _ line: Int, _ who: String, _ body: String, resolved: Bool) -> HostingThread {
      HostingThread(path: "src/retry.ts", line: line, resolved: resolved, outdated: false,
                    comments: [HostingComment(actor: who, body: body, at: now.addingTimeInterval(-17 * 3600), url: "https://github.com/harbor/mirror/pull/482#discussion_r\(id)")], side: "RIGHT", hunk: hunk, id: id)
    }
    return [
      "harbor/mirror#482": HostingItem(title: "Retry with a capped backoff", author: "dana-lee", state: .merged, updatedAt: now.addingTimeInterval(-3 * 3600), additions: 148, deletions: 31,
                                       checks: CheckCounts(passed: 6, failed: 0, pending: 0), reviewDecision: "APPROVED", threads: [
                                         thread("4821", 41, "kenji-mori", "This waits as long as the server says. Cap it at 30 s?", resolved: true),
                                         thread("4822", 38, "ana-silva", "`MAX_WAIT` should come from the mirror config, not a constant.", resolved: false),
                                       ], verdicts: [
                                         HostingVerdict(kind: .approved, actor: "kenji-mori", at: now.addingTimeInterval(-978 * 60)),
                                         HostingVerdict(kind: .merged, actor: "dana-lee", at: now.addingTimeInterval(-970 * 60)),
                                       ]),
      "harbor/mirror#491": HostingItem(title: "Document mirror timeouts and retries", author: "mira-okafor", state: .open, updatedAt: now.addingTimeInterval(-3600), draft: true, additions: 86,
                                       deletions: 12, checks: CheckCounts(passed: 6, failed: 0, pending: 0)),
      "harbor/mirror#455": HostingItem(title: "Report which mirror served a file", author: "sam-reyes", state: .open, updatedAt: now.addingTimeInterval(-48 * 3600), isIssue: true),
    ]
  }

  /// As the server answers it.
  static func search(_ query: String, within: UUID?, in state: ChatState) -> ChatSearched {
    let hits = state.conversations.values.filter { within == nil || $0.id == within || $0.topic?.group == within }.flatMap { conversation in
      (conversation.messages + conversation.threads.values.flatMap(\.messages)).filter { $0.event == nil && !$0.deleted && ChatFind.hasAll(query, $0.text) }.map { message in
        ChatHit(conversation: conversation.id, message: message, under: message.thread.flatMap { conversation.message($0)?.number })
      }
    }
    return ChatSearched(query: query, within: within, page: 0, hits: hits.sorted { $0.message.sentAt > $1.message.sentAt }, more: false)
  }

  /// As the server lists them.
  static func files(_ key: ChatFileList.Key, in state: ChatState) -> ChatFileList {
    let files = state.conversations.values.filter { key.which == .mine || state.placeOfFiles($0.id) == key.place }.flatMap { conversation in
      conversation.messages.flatMap { message in
        (message.files ?? []).filter { key.which == .mine ? message.from == dana : ($0.picture != nil) == (key.which == .pictures) }
          .map { ChatSharedFile(file: $0, conversation: conversation.id, message: message.id, number: message.number, from: message.from, sentAt: message.sentAt) }
      }
    }
    return ChatFileList(which: key.which, place: key.place, page: 0, files: files.sorted { $0.sentAt > $1.sentAt }, count: files.count)
  }

  static let people = ["kenji-mori": HostingProfile(id: 2, login: "kenji-mori", name: "Kenji Mori", bio: "Maintains harbor/mirror. Likes boring, correct code.")]

  #if DEBUG
    /// One evening on a pull request, as each of two people has it: work goes on, waits, was pushed, or is reviewed again.
    enum WorkScene: String {
      case live = "chats-work", waits = "chats-work-waits", fix = "chats-work-fix", mine = "chats-work-mine", rests = "chats-work-rests", list = "chats-work-list",
           resolved = "chats-work-resolved"

      /// One of the sample's own: a Mac has a task on the first.
      var item: ChatItem {
        ChatItem(repository: "sample/app", number: self == .fix ? 142 : 147)
      }
    }

    private static let jane = GitHubUser(id: 1002, login: "jane-example")
    private static let author = GitHubUser(id: 1001, login: "sam-example")

    private static func fixing(_ item: ChatItem, _ now: Date, to: ChatWork.What?, since: Int = 0, ended: ChatWork.How? = nil, away: Int64? = nil) -> ChatWork {
      var steps = [ChatWork.Step(what: .start, at: ago(27, now)), .init(what: .read, at: ago(25, now), count: 7), .init(what: .change, at: ago(11, now), count: 4, added: 64, removed: 12)]
      if to != .wait {
        steps.append(.init(what: .wait, at: ago(5, now), took: 4 * 60000))
        steps.append(.init(what: .test, at: ago(1, now), passed: ended == .done ? true : nil))
      } else {
        steps.append(.init(what: .wait, at: ago(since, now)))
      }
      if ended == .done {
        steps.append(.init(what: .push, at: ago(0, now), count: 1, commit: "8be21f0" + String(repeating: "3", count: 33)))
      }
      return ChatWork(kind: .fix, pull: item.key, comments: [42], whom: [jane.id], agent: true, again: false, steps: steps, now: to.map { .init(what: $0, since: ago(since, now)) },
                      end: ended.map { .init(how: $0, at: ago(0, now)) }, awaySince: away)
    }

    static func work(_ scene: WorkScene, now: Date = .now) -> ChatState {
      let mine = [.waits, .fix, .mine, .resolved].contains(scene)
      let (you, other) = mine ? (author, jane) : (jane, author)
      var state = state(now: now)
      state.people?.work = true
      state.people?.friends = [ChatPerson(github: other, shared: 3)]
      state.conversations = [:]
      state.groups = [:]
      var said = [message(9700, author, "Could you take a look at \(scene.item.key)?", ago(46, now)),
                  message(9701, jane, "Almost there. One thing before I approve:\n\(scene.item.pullURL?.absoluteString ?? "")#discussion_r42", ago(29, now))]
      func shows(_ number: Int, _ from: GitHubUser, _ at: Int64, _ work: ChatWork) -> ChatMessage {
        var shown = message(number, from, "", at)
        shown.work = work
        shown.editedAt = work.end?.at ?? work.now?.since
        return shown
      }
      if scene != .fix {
        said.append(message(9702, author, "Good catch. My agent is on it.", ago(28, now)))
      }
      switch scene {
      case .fix: break
      case .live, .list: said.append(shows(9703, author, ago(27, now), fixing(scene.item, now, to: .test, since: 1)))
      case .waits: said.append(shows(9703, author, ago(27, now), fixing(scene.item, now, to: .wait, since: 2)))
      case .rests: said.append(shows(9703, author, ago(27, now), fixing(scene.item, now, to: .test, since: 1, away: ago(6, now))))
      case .mine, .resolved: said.append(shows(9703, author, ago(27, now), fixing(scene.item, now, to: nil, ended: .done)))
      }
      if [.live, .waits, .list, .resolved].contains(scene) {
        said.append(message(9704, jane, "No rush. I’m around until six.", ago(9, now)))
      }
      if scene == .mine {
        said.append(message(9705, jane, "That was quick. Looking at it now.", ago(9, now)))
        said.append(shows(9706, jane, ago(8, now), ChatWork(kind: .review, pull: scene.item.key, comments: [], whom: [author.id], agent: true, again: true, steps: [
          .init(what: .start, at: ago(8, now)), .init(what: .read, at: ago(6, now), count: 5), .init(what: .check, at: ago(3, now)), .init(what: .person, at: ago(1, now)),
        ], now: .init(what: .person, since: ago(1, now)))))
      }
      add(ChatStanding(id: withKenji, status: .open, members: [.init(github: you, read: said.count), .init(github: other, read: said.count)], unread: 0, mentions: 0, muted: false), said, to: &state)
      return state
    }

    static func workItems(_ scene: WorkScene, now: Date = .now) -> [String: HostingItem] {
      let comment = HostingComment(actor: "jane-example", body: "If the answer gets lost, the next try charges the card again. Each order needs its own key.", at: now, url: "\(scene.item.pullURL?.absoluteString ?? "")#discussion_r42")
      return [scene.item.key: HostingItem(title: "Retry failed payments", author: "sam-example", state: .open, updatedAt: now, additions: 38, deletions: 6, checks: CheckCounts(passed: 12, failed: 0, pending: 0),
                                          threads: [HostingThread(path: "src/payments.ts", line: 42, resolved: scene == .resolved, outdated: false, comments: [comment], side: "RIGHT", hunk: nil, id: "42", canResolve: true)], branch: "retries")]
    }

    /// `--ui-screen chats-‹page›`: a page of the sample chats.
    @MainActor static func open(_ screen: String, in shell: Shell, _ chats: Chats) {
      let route: ChatsRoute? = switch screen {
      case "chats-direct": .chat(withKenji)
      case "chats-request": .chat(withPriya)
      case "chats-group": .chat(general)
      case "chats-thread": .thread(conversation: general, message: beforeTheCut)
      case "chats-details": .group(group)
      case "chats-requests": .requests
      case "chats-add": .add
      case "chats-pins": .pins(general)
      case "chats-memo", "chats-memo-first", "chats-memo-locked": .chat(memo)
      case "chats-memo-find": .search(memo)
      case "chats-memo-files": .files(memo)
      case "chats-memo-pins": .pins(memo)
      case "chats-found", "chats-find": .chat(withKenji)
      default: nil
      }
      route.map(shell.open(chat:))
      if let stands: Memo = screen == "chats-memo-first" ? .empty : screen == "chats-memo-locked" ? .locked : nil {
        Task {
          try? await Task.sleep(for: .seconds(1))
          chats.show(sample: nil)
          chats.show(sample: state(memo: stands))
        }
      }
      if screen == "chats-memo-find" {
        chats.search("the cap", within: memo)
      }
      if ["chats-found", "chats-find"].contains(screen) {
        Task {
          // Once the sample chats are there.
          try? await Task.sleep(for: .seconds(1))
          chats.search("backoff", within: withKenji)
          if screen == "chats-find" {
            shell.push(ChatsRoute.search(withKenji))
          } else {
            chats.jump = chats.state.searchedWithin?.hits.first.map { ChatJump($0, query: "backoff") }
          }
        }
      }
      if let scene = WorkScene(rawValue: screen) {
        Task {
          try? await Task.sleep(for: .seconds(1))
          chats.show(sample: nil)
          chats.show(sample: work(scene))
          chats.github.show(sample: workItems(scene), people: [:])
          if scene == .list {
            shell.area = .chats
          } else {
            shell.open(chat: .chat(withKenji))
          }
        }
      }
      if screen == "chats-settings" {
        shell.area = .settings
        shell.settingsPath = NavigationPath([SettingsRoute.chat])
      }
    }
  #endif

  /// In minutes.
  private static let day = 24 * 60

  private static func ago(_ minutes: Int, _ now: Date) -> Int64 {
    Int64(now.timeIntervalSince1970 * 1000) - Int64(minutes) * 60000
  }

  /// With all its words, since there's no server to ask for the rest.
  private static func file(_ number: Int, _ name: String, _ words: String) -> ChatFile {
    ChatFile(id: id(number), name: name, size: words.utf8.count, words: .init(start: words, lines: words.count { $0 == "\n" }))
  }

  private static func message(_ number: Int, _ from: GitHubUser, _ text: String, _ at: Int64, files: [ChatFile]? = nil, replyTo: Int? = nil, thread: Bool = false,
                              event: ChatMessage.Event? = nil, reactions: [ChatMessage.Reaction] = []) -> ChatMessage
  {
    ChatMessage(id: id(number), number: 0, change: 0, from: from, text: text, files: files, replyTo: replyTo.map { id($0) }, thread: thread ? beforeTheCut : nil, event: event, sentAt: at,
                reactions: reactions)
  }

  private static func numbered(_ message: ChatMessage, _ number: Int) -> ChatMessage {
    ChatMessage(id: message.id, number: number, change: number, from: message.from, text: message.text, files: message.files, replyTo: message.replyTo, thread: message.thread,
                replies: message.replies, event: message.event, sentAt: message.sentAt, editedAt: message.editedAt, reactions: message.reactions, sealed: message.sealed, work: message.work)
  }

  private static func direct(_ id: UUID, _ other: GitHubUser, status: ChatStanding.Status = .open, unread: Int, read: Int, pinned: Bool = false, in state: inout ChatState,
                             _ messages: [ChatMessage])
  {
    add(ChatStanding(id: id, status: status, members: [.init(github: dana, read: read), .init(github: other, read: messages.count)], unread: unread, mentions: unread, muted: false, pinned: pinned), messages, to: &state)
  }

  private static func topic(_ id: UUID, _ name: String, unread: Int, last: Int, in state: inout ChatState, _ messages: [ChatMessage]) {
    add(ChatStanding(id: id, status: .open, members: [.init(github: dana, read: last - unread)], topic: .init(group: group, name: name, last: last), unread: unread, mentions: 0, muted: false), messages, to: &state)
  }

  private static func pin(_ messages: [(number: Int, by: GitHubUser)], in conversation: UUID, of state: inout ChatState, _ now: Date) {
    let held = state.conversations[conversation]
    state.conversations[conversation]?.pins = messages.compactMap { pin in held?.message(id(pin.number)).map { .init(message: $0, by: pin.by, at: ago(60, now)) } }
  }

  private static func add(_ standing: ChatStanding, _ messages: [ChatMessage], to state: inout ChatState) {
    var held = ChatConversation(standing: standing)
    held.log = ChatThread(messages: messages.enumerated().map { numbered($1, $0 + 1) }, whole: true)
    held.latest = messages.count
    state.conversations[standing.id] = held
  }
}
