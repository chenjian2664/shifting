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

/// Why files didn't go: no room left for you, a full disk, or more in a day than the server takes.
enum ChatRefusal: String, Codable {
  case room, disk, day

  var words: String {
    switch self {
    case .room: String(localized: "You have no room left on this server.")
    case .disk: String(localized: "The server’s disk is nearly full.")
    case .day: String(localized: "That’s more than the server takes from you in a day.")
    }
  }
}

/// A message of yours the server hasn't sent back yet, to a conversation or to a person you have none with; `unsent` once it should have.
struct ChatOutgoing: Codable, Equatable, Identifiable {
  var id = UUID()
  var conversation: UUID?
  var person: Int64?
  let text: String
  var files: [ChatFile] = []
  var replyTo: UUID?
  var thread: UUID?
  var sentAt = Date.now
  var unsent = false
  var why: ChatRefusal?

  /// A first message names its recipient, as it has no conversation ID yet.
  func confirmed(by echo: ChatMessage, in chat: ChatConversation) -> Bool {
    guard echo.id == id, echo.from.id == chat.me?.id, echo.thread == thread else { return false }
    if let conversation {
      return chat.id == conversation
    }
    return person != nil && chat.topic == nil && chat.other?.id == person
  }
}

struct ChatThread: Equatable {
  var messages: [ChatMessage] = []
  /// It starts with the first message held.
  var whole = false
  var loading = false

  /// The first number it covers.
  var start: Int {
    whole ? 0 : messages.first?.number ?? 0
  }
}

/// Messages further back than the newest ones held, around one jumped to: all there are from the first here to the number `end`.
struct ChatStretch: Equatable {
  var messages: [ChatMessage]
  var whole: Bool
  var end: Int

  var start: Int {
    whole ? 0 : messages.first?.number ?? 0
  }
}

struct ChatConversation: Equatable, Identifiable {
  var standing: ChatStanding
  /// In order; older ones wait on the server until they're asked for. What's in a thread is left out.
  var log = ChatThread()
  /// The threads opened here, by the message each is under.
  var threads: [UUID: ChatThread] = [:]
  var past: ChatStretch?
  var pins: [ChatPins.Pin] = []
  /// The highest message number heard, in a thread or not.
  var latest = 0
  /// Every change up to here is held, so a catch-up asks for what's after it.
  var change = 0

  /// The latest change heard, which may come before earlier ones while catching up.
  var heard = 0
  /// The server listed it since this run started.
  var listed = true
  /// Your memo, which has no one else in it.
  var isMemo = false

  var id: UUID {
    standing.id
  }

  /// A message by its ID, among the newest or around one jumped to.
  func message(_ id: UUID) -> ChatMessage? {
    messages.first { $0.id == id } ?? past?.messages.first { $0.id == id }
  }

  var messages: [ChatMessage] {
    log.messages
  }

  var topic: ChatStanding.Topic? {
    standing.topic
  }

  var me: GitHubUser? {
    standing.members.first?.github
  }
}

/// What this iPhone keeps of its chats, in memory: it starts from the server each time the app does, and catches up after each
/// connection. The Mac's `chat.ts` keeps the same by the same rules.
struct ChatState: Equatable {
  /// Settings replace the entire record. Keep the latest edit separate from what the server confirmed.
  struct PendingSettings: Equatable {
    let id = UUID()
    let privacy: ChatPrivacy
    let notifications: ChatNotifications
    var unconfirmed = false
  }

  /// Where chat stands: off, not connected, connected, on a server that has no chat, or kept off it by an admin.
  enum Link: Equatable {
    case off, connecting, connected, unsupported, suspended
  }

  var link = Link.off
  /// Until the first run's frames are all in.
  var catching = false
  /// It caught up once since chat came on.
  var caughtUp = false
  /// Nil until the server says; it never does to someone without a GitHub username on their account.
  var people: ChatPeople?
  var pendingSettings: PendingSettings?

  var settings: ChatPeople? {
    guard var people, let pendingSettings else { return people }
    people.privacy = pendingSettings.privacy
    people.notifications = pendingSettings.notifications
    return people
  }

  var conversations: [UUID: ChatConversation] = [:]
  var groups: [UUID: ChatGroup] = [:]
  /// The groups the server listed since this run started.
  var listedGroups: Set<UUID> = []
  var outbox: [ChatOutgoing] = []
  var found: ChatFound?
  var looked: ChatLooked?
  var linked: ChatLinked?
  /// The last search of every chat, and the last one within a chat or group.
  var searched: ChatSearched?
  var searchedWithin: ChatSearched?
  var files: [ChatFileList.Key: ChatFileList] = [:]
  /// File lists have no revision. Keep removals even for replies whose thread was never opened.
  var remainingFiles: [UUID: Set<UUID>] = [:]
  /// The devices that can open your memo, or will.
  var memoDevices: [HelperChat.Memo.Device] = []

  /// Each connection starts a run, after which the server says what was missed. A thread whose page the last one didn't bring is
  /// asked for again.
  mutating func startRun() {
    catching = true
    listedGroups = []
    for id in conversations.keys {
      conversations[id]?.listed = false
      conversations[id]?.log.loading = false
      let waiting = conversations[id]?.threads.filter(\.value.loading).keys ?? [:].keys
      waiting.forEach { conversations[id]?.threads[$0] = nil }
    }
  }

  /// Returns only outgoing messages confirmed by this frame, so their files and timeouts can be released together.
  @discardableResult
  mutating func apply(_ frame: ChatFrame) -> [UUID: ChatOutgoing] {
    switch frame {
    case let .state(people):
      self.people = people
      if pendingSettings?.privacy == people.privacy, pendingSettings?.notifications == people.notifications {
        pendingSettings = nil
      }
      if let memo = people.memo {
        let standing = ChatStanding(id: memo.conversation, status: .open, members: [.init(github: memo.github)], unread: 0, mentions: 0, muted: false)
        // What came in it before it was named wasn't sealed, so it isn't theirs.
        var held = conversations[memo.conversation].flatMap { $0.isMemo ? $0 : nil } ?? ChatConversation(standing: standing)
        held.standing = standing
        held.listed = true
        held.isMemo = true
        conversations[memo.conversation] = held
      }
    case let .found(found): self.found = found
    case let .looked(looked): self.looked = looked
    case let .linked(linked): self.linked = linked
    case let .conversation(standing):
      guard standing.status != .hidden else {
        conversations[standing.id] = nil
        discardUnlisted()
        // Without members it's over: who left the server isn't to be found there any more either.
        if standing.members.isEmpty {
          found = nil
        }
        break
      }
      conversations[standing.id, default: ChatConversation(standing: standing)].standing = standing
      conversations[standing.id]?.listed = true
    case let .messages(page):
      updateFiles(page)
      conversations[page.conversation]?.receive(page, catching: catching)
      searched?.update(page)
      searchedWithin?.update(page)
      guard !outbox.isEmpty, let chat = conversations[page.conversation] else { break }
      let echoes = Dictionary(page.messages.map { ($0.id, $0) }) { $1 }
      var sent: [UUID: ChatOutgoing] = [:]
      outbox.removeAll { waiting in
        guard let echo = echoes[waiting.id], waiting.confirmed(by: echo, in: chat) else { return false }
        sent[waiting.id] = waiting
        return true
      }
      return sent
    case let .pins(pins): conversations[pins.conversation]?.pins = pins.pins
    case let .searched(page): take(page)
    case let .listedFiles(page): take(page)
    case .passed: break
    case let .group(group):
      groups[group.id] = group
      listedGroups.insert(group.id)
    case let .gone(group):
      groups[group] = nil
      conversations = conversations.filter { $0.value.topic?.group != group }
      discardUnlisted()
    case .caughtUp:
      catching = false
      caughtUp = true
      groups = groups.filter { listedGroups.contains($0.key) }
      conversations = conversations.filter(\.value.listed).mapValues { held in
        var held = held
        held.change = held.heard
        held.latest = max(held.latest, held.topic?.last ?? 0)
        // One that nothing came of has nothing: the server doesn't say so.
        held.log.whole = held.log.whole || held.messages.isEmpty
        return held
      }
      discardUnlisted()
    }
    return [:]
  }

  /// Hiding a chat or leaving a group stops its updates, including deletions. A reconnect can be the first we hear of either.
  private mutating func discardUnlisted() {
    searched?.hits.removeAll { conversations[$0.conversation] == nil }
    searchedWithin?.hits.removeAll { conversations[$0.conversation] == nil }
    if let linked, groups[linked.group] == nil {
      self.linked = nil
    }
    for key in files.keys where key.which != .mine {
      if let place = key.place, groups[place] == nil, conversations[place] == nil {
        files[key] = nil
      } else {
        files[key]?.removeUnlisted(in: conversations)
      }
    }
  }

  /// A search's first page takes the last one's place, and the next ones join it. A message that came meanwhile moves the rest on, so
  /// one can come twice.
  private mutating func take(_ page: ChatSearched) {
    // A reply to a search may arrive after news of an edit or deletion.
    var page = page
    page.hits = page.hits.compactMap { hit in
      guard conversations[hit.conversation]?.isMemo == false else { return nil }
      return hit.updated(with: message(hit.message.id, in: hit.conversation), query: page.query)
    }
    let place = page.within == nil ? \ChatState.searched : \.searchedWithin
    guard page.page > 0 else {
      self[keyPath: place] = page
      return
    }
    guard let held = self[keyPath: place], held.query == page.query, held.within == page.within, held.page + 1 == page.page else { return }
    let known = Set(held.hits.map(\.message.id))
    self[keyPath: place] = page
    self[keyPath: place]?.hits = held.hits + page.hits.filter { !known.contains($0.message.id) }
  }

  func canOpen(_ shared: ChatSharedFile) -> Bool {
    guard let chat = conversations[shared.conversation] else { return false }
    if chat.isMemo {
      return chat.message(shared.message)?.files?.contains { $0.id == shared.id } == true
    }
    return remainingFiles[shared.message]?.contains(shared.id) != false
  }

  private mutating func updateFiles(_ page: ChatPage) {
    guard let chat = conversations[page.conversation], !chat.isMemo else { return }
    var changed = false
    for message in page.messages {
      // A file removed before its list arrives may leave just a caption. Every such change comes after the message's number.
      guard message.deleted || message.files?.isEmpty == false || remainingFiles[message.id] != nil || (page.before == nil && message.change > message.number) else { continue }
      // A sent message can lose attachments but can never acquire new ones. Even a late history page must respect that.
      let ids = message.deleted ? [] : Set((message.files ?? []).map(\.id))
      let left = remainingFiles[message.id]?.intersection(ids) ?? ids
      if remainingFiles[message.id] != left {
        remainingFiles[message.id] = left
        changed = true
      }
    }
    guard changed else { return }
    let place = chat.topic?.group ?? chat.id
    for key in files.keys where key.place == place || key.which == .mine {
      files[key]?.removeDropped(remainingFiles)
    }
  }

  /// As with a search.
  private mutating func take(_ page: ChatFileList) {
    let held = page.page == 0 ? [] : files[page.key]?.files ?? []
    guard page.page == 0 || files[page.key]?.page == page.page - 1 else { return }
    // A request sent while still a member can finish after removal. What you sent remains yours to manage.
    var visible = page
    if page.which != .mine {
      guard let place = page.place, groups[place] != nil || conversations[place] != nil else { return }
      visible.removeUnlisted(in: conversations)
    }
    visible.removeDropped(remainingFiles)
    let known = Set(held.map(\.id))
    files[page.key] = visible
    files[page.key]?.files = held + visible.files.filter { !known.contains($0.id) }
    // Past the last page there's no more to ask for, whatever came or went meanwhile.
    if page.files.isEmpty {
      files[page.key]?.count = held.count
    }
  }

  /// Leaves one file out of a message that's on its way; a message left with nothing goes with its last one.
  mutating func leaveOut(_ file: UUID, of message: UUID) {
    guard let index = outbox.firstIndex(where: { $0.id == message }) else { return }
    outbox[index].files.removeAll { $0.id == file }
    if outbox[index].files.isEmpty, outbox[index].text.isEmpty {
      outbox.remove(at: index)
    }
  }

  /// The page before the first message held is on its way; for a thread not opened yet, its newest.
  mutating func load(_ conversation: UUID, thread: UUID?) {
    if let thread {
      conversations[conversation]?.threads[thread, default: ChatThread()].loading = true
    } else {
      conversations[conversation]?.log.loading = true
    }
  }
}

private extension ChatFileList {
  mutating func removeDropped(_ remaining: [UUID: Set<UUID>]) {
    let before = files.count
    files.removeAll { remaining[$0.message]?.contains($0.id) == false }
    count = max(files.count, count - (before - files.count))
  }

  mutating func removeUnlisted(in conversations: [UUID: ChatConversation]) {
    let before = files.count
    files.removeAll { shared in
      guard let chat = conversations[shared.conversation], !chat.isMemo else { return true }
      return chat.id != place && chat.topic?.group != place
    }
    count = max(files.count, count - (before - files.count))
  }
}

private extension ChatSearched {
  /// A search can hold messages older than the conversation's loaded history.
  mutating func update(_ page: ChatPage) {
    guard hits.contains(where: { $0.conversation == page.conversation }) else { return }
    hits = hits.compactMap { hit in
      guard hit.conversation == page.conversation else { return hit }
      guard let current = page.messages.first(where: { $0.id == hit.message.id }) else { return page.gap ? nil : hit }
      return hit.updated(with: current, query: query)
    }
  }
}

private extension ChatHit {
  func updated(with current: ChatMessage?, query: String) -> ChatHit? {
    guard let current, current.change > message.change else { return self }
    guard !current.deleted, ChatFind.hasAll(query, current.text) else { return nil }
    return ChatHit(conversation: conversation, message: current, under: under)
  }
}

private extension ChatConversation {
  /// The older page this iPhone asked for, or news. A page says nothing about what was heard, since it can hold changes whose news
  /// never came or is still on its way. News of a message older than the first held is left out, since the ones between aren't held;
  /// its page comes as it stands then.
  mutating func receive(_ page: ChatPage, catching: Bool) {
    let skipped = page.skipped ?? 0
    // A restored topic's history precedes the updated parent. Only the new reply can notify.
    latest = page.messages.reduce(latest) { max($0, $1.number) }
    if let before = page.before {
      let whole = page.messages.count + skipped < ChatLimits.page
      if let thread = page.thread {
        threads[thread] = threads[thread].map { ChatThread(messages: $0.messages.merged(page.messages), whole: whole) }
      } else {
        add(ChatStretch(messages: page.messages, whole: whole, end: before))
      }
      return
    }
    heard = page.messages.reduce(heard) { max($0, $1.change) }
    if !catching {
      change = heard
    }
    pins = pins.compactMap { pin in
      guard let now = page.messages.first(where: { $0.id == pin.message.id && $0.change >= pin.message.change }) else { return pin }
      return now.deleted ? nil : ChatPins.Pin(message: now, by: pin.by, at: pin.at)
    }
    let news = page.messages.filter { $0.thread == nil }
    guard !page.gap else {
      threads = [:]
      past = nil
      let first = news.first?.number ?? 0
      log.messages = log.messages.filter { $0.number >= first }.merged(news)
      log.whole = news.count + skipped < ChatLimits.page
      return
    }
    log.messages = log.messages.merged(news.filter { [start = log.start] in $0.number >= start })
    if let held = past {
      past?.messages = held.messages.merged(news.filter { $0.number >= held.start && $0.number < held.end })
    }
    // The rest of a thread is asked for as it opens.
    var replies: [UUID: [ChatMessage]] = [:]
    for message in page.messages {
      guard let id = message.thread, let thread = threads[id], thread.loading || message.number >= thread.messages.first?.number ?? 0 else { continue }
      replies[id, default: []].append(message)
    }
    for (id, incoming) in replies {
      if let thread = threads[id] {
        threads[id]?.messages = thread.messages.merged(incoming)
      }
    }
  }

  /// An older page joins the newest messages where it reaches them, or the ones around a message jumped to, or it takes the place of
  /// those.
  mutating func add(_ page: ChatStretch) {
    var run = page
    let around = past.flatMap { page.end >= $0.start && page.start <= $0.end ? $0 : nil }
    if let around {
      run = ChatStretch(messages: around.messages.merged(page.messages), whole: around.whole || page.whole, end: max(around.end, page.end))
    }
    log.loading = false
    if run.end < log.start {
      past = run
    } else {
      // All of a memo comes, whatever shows of it: the ones around a note jumped to stay until it reaches them.
      if around != nil {
        past = nil
      }
      log.messages = log.messages.merged(run.messages)
      log.whole = log.whole || run.whole
    }
  }
}

private extension [ChatMessage] {
  /// Each message once, as its latest change left it, by its number; numbers may skip.
  func merged(_ news: [ChatMessage]) -> [ChatMessage] {
    guard !news.isEmpty else { return self }
    // Only index the incoming page. The history is already in order and may contain the entire memo.
    var incoming = Dictionary(news.map { ($0.id, $0) }) { $0.change > $1.change ? $0 : $1 }
    var result = self
    var ordered = true
    for (index, held) in enumerated() {
      if let next = incoming.removeValue(forKey: held.id), held.change <= next.change {
        ordered = ordered && held.number == next.number
        result[index] = next
      }
      if incoming.isEmpty {
        break
      }
    }
    let additions = incoming.values.sorted { $0.number < $1.number }
    if ordered {
      guard let start = additions.first, let end = additions.last else { return result }
      if start.number > result.last?.number ?? 0 {
        return result + additions
      }
      if end.number < result.first?.number ?? 0 {
        return additions + result
      }
    }
    result.append(contentsOf: additions)
    result.sort { $0.number < $1.number }
    return result
  }
}
