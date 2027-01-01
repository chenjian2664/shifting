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
import Observation
import ShiftingSync
import UserNotifications

/// Chat on this iPhone with the people on its Macs' Remote server: it keeps the conversations while the app runs, asks for what it
/// missed after each connection, and sends again what the server never answered.
@MainActor
@Observable
final class Chats {
  /// A build can leave Chats out, should the App Store refuse them.
  static let isInThisBuild = Bundle.main.object(forInfoDictionaryKey: "ShiftingChats") as? String == "YES"
  let isIncluded: Bool
  private(set) var state = ChatState()
  /// Turned on on this iPhone; nothing connects for chat until then.
  private(set) var isOn: Bool
  /// Sample data stands in, and nothing is sent.
  private(set) var isSample = false
  /// Where each message's reply on GitHub stands, until the server says it was posted. Kept here, so leaving the chat doesn't lose it.
  private(set) var replies: [UUID: GitHubReply] = [:]
  /// What GitHub says about the pull requests, issues and people in them.
  let github = ChatGitHub()
  /// What a tapped notification or link opens; the shell takes it and clears it.
  var opening: ChatsRoute?
  /// A message to go to: the chat it's in takes it, once it's on screen.
  var jump: ChatJump?
  /// What waits over the words, by who or what they're for, as the words not sent.
  private(set) var waiting: [String: [ChatWaitingFile]] = [:]
  /// How much of each file on its way has got across, sent or loaded, by its ID. Apart from `state`, so a chat isn't drawn again for each
  /// piece.
  private(set) var across: [UUID: Int] = [:]
  /// The people whose pictures you asked to see, though they aren't your friends.
  private var shown: Set<String>
  /// The chat each page in front shows, which needs no banner, by page: a thread's is over its chat's.
  @ObservationIgnored var onScreen: [UUID: UUID] = [:]
  /// Says why something didn't go.
  @ObservationIgnored var say: (String) -> Void = { _ in }

  enum GitHubReply: Equatable {
    case posting, failed(String), posted(String), interrupted(Review)
  }

  /// The approval belongs to this sign-in and the comment the person saw when sending.
  struct Review: Codable, Equatable {
    let session: UUID
    let login: String
    let item: ChatItem
    let comment: Int64
    let thread: String
  }

  /// A message the server hasn't sent back by now, while connected, didn't go: it gives no answer to one it won't take.
  @ObservationIgnored private let echo: @MainActor () async throws -> Void
  @ObservationIgnored private let defaults: UserDefaults
  @ObservationIgnored private let server: CompanionServer
  @ObservationIgnored private let hosting: HostingAccounts?
  @ObservationIgnored private var run: UUID?
  /// Who may write to this person, if chosen as chat is turned on, until the server says so, too: a connection, or the app, can end before it heard.
  private struct Starting: Codable {
    let owner: CompanionServer.ChatEnrollment
    var who: ChatWho
  }

  private var starting: Starting? {
    get { defaults.data(forKey: Self.whoKey).flatMap { try? JSONDecoder().decode(Starting.self, from: $0) } }
    set { defaults.set(newValue.flatMap { try? JSONEncoder().encode($0) }, forKey: Self.whoKey) }
  }

  /// Survives the chat acknowledgement until the separate GitHub write finishes.
  @ObservationIgnored private var pendingReplies: [UUID: Review] = [:]
  /// GitHub has committed these. Only chat's link to the new comment is still pending.
  @ObservationIgnored private var posted: [UUID: String] = [:]
  /// Words typed and not sent, by conversation or person, or by the thread they're for.
  @ObservationIgnored var drafts: [String: String] = [:]
  /// The server said so since this connection began: an older one drops a device that asks about files.
  @ObservationIgnored private var takesFiles = false
  /// The messages whose files are on their way, each with the one going now and what stops it.
  @ObservationIgnored private var sending: [UUID: (file: UUID, task: Task<Void, any Error>)] = [:]
  /// What went with the connection there is now.
  @ObservationIgnored private var went: [UUID: Task<Void, Never>] = [:]
  @ObservationIgnored private var loading: [UUID: Task<URL, any Error>] = [:]
  @ObservationIgnored private(set) lazy var files = ChatFiles(going: folder, way: { [server, ownWay] in ownWay?() ?? server.chatFiles },
                                                              askPass: { [weak self] in self.map { $0.takesFiles && $0.server.send(chat: ChatAction.pass.line) } ?? false },
                                                              sealing: { [weak self] in self?.memo.seal(of: $0) })
  @ObservationIgnored private var memo = ChatMemo()
  /// Stands in for the server's address in tests.
  @ObservationIgnored private let ownWay: (@MainActor @Sendable () -> ChatFiles.Way?)?
  /// What hasn't gone, for when iOS closes the app meanwhile.
  @ObservationIgnored private let folder: URL
  @ObservationIgnored private var isRestored = false
  @ObservationIgnored private let background: BackgroundTime
  @ObservationIgnored private var isAway = false
  @ObservationIgnored private var finishing: Task<Void, Never>?

  private static let onKey = "chatOn"
  private static let whoKey = "chatWho"
  private static let shownKey = "chatPicturesShown"

  init(server: CompanionServer, hosting: HostingAccounts? = nil, defaults: UserDefaults = .standard, echo: @escaping @MainActor () async throws -> Void = { try await Task.sleep(for: .seconds(20)) }, isIncluded: Bool = Chats.isInThisBuild,
       folder: URL = .applicationSupportDirectory.appending(path: "Chats", directoryHint: .isDirectory), background: BackgroundTime = BackgroundTime(),
       files: (@MainActor @Sendable () -> ChatFiles.Way?)? = nil)
  {
    self.folder = folder
    self.background = background
    self.server = server
    self.hosting = hosting
    self.defaults = defaults
    self.echo = echo
    self.isIncluded = isIncluded
    ownWay = files
    shown = Set(defaults.stringArray(forKey: Self.shownKey) ?? [])
    isOn = isIncluded && defaults.bool(forKey: Self.onKey)
    hosting?.onGitHubChange = { [weak self] in
      guard let self else { return }
      github.reset()
      for (id, review) in pendingReplies where replies[id] == nil {
        replies[id] = .interrupted(review)
      }
    }
    server.onChat = { [weak self] in self?.take($0) }
    server.update(chat: isOn)
  }

  /// The server chat runs on, as it goes by in the app; nil when no paired Mac names one.
  var host: String? {
    isSample ? "chat.example.com" : server.chatHost.map { CompanionServer.name($0) }
  }

  /// Who the server says you are: your GitHub username there, once an admin gave it.
  var me: GitHubUser? {
    state.conversations.values.lazy.compactMap(\.me).first ?? server.chatAccount?.github
  }

  /// Connected, but the server doesn't know who this person is on GitHub, so nobody could find them.
  var isUnnamed: Bool {
    state.link == .connected && state.people == nil && server.chatAccount.map { $0.github == nil } == true
  }

  /// GitHub says who they are, asked by the Chats page of their Mac.
  var connectsOnMac: Bool {
    server.chatAccount?.connectsGitHub == true
  }

  /// Whose invite brought this person here, until the two have met.
  var invitedBy: GitHubUser? {
    server.chatAccount?.invitedBy
  }

  /// How many days the server keeps what's said, which it also says while chat is off here; nil for good.
  var days: Int? {
    state.people?.chatDays ?? server.chatAccount?.chatDays
  }

  /// None of the servers has chat.
  var hasNoChat: Bool {
    server.hasNoChat
  }

  var enrollment: CompanionServer.ChatEnrollment? {
    server.chatEnrollment
  }

  func sharing(in conversation: UUID) -> ChatSharing? {
    guard let owner = enrollment, state.people?.work == true, let held = state.conversations[conversation],
          held.standing.status == .open, !held.isMemo, held.me?.id == owner.github else { return nil }
    return ChatSharing(owner: owner, conversation: conversation)
  }

  func audience(_ destination: ChatSharing?, from mac: UUID) -> ChatConversation? {
    guard let destination, state.link == .connected, !state.catching, server.sharesChat(with: mac),
          sharing(in: destination.conversation) == destination else { return nil }
    return state.conversations[destination.conversation]
  }

  func sharesProgress(_ destination: ChatSharing?) -> Bool {
    destination?.isOn(defaults) == true
  }

  /// A sheet can outlast its chat. Work still starts privately if the person, chat or Mac can no longer share it.
  func progress(_ destination: ChatSharing?, on: Bool, from mac: UUID, item: ChatItem, for author: String, comments: [Int64] = [], again: Bool = false) -> WorkShare? {
    guard let destination, let chat = audience(destination, from: mac) else { return nil }
    destination.keep(on, defaults)
    guard on else { return nil }
    let whom = state.person(named: author, in: chat.id).map { [$0.id] } ?? []
    return WorkShare(conversation: chat.id, pull: "\(item.repository)#\(item.number)", comments: comments, whom: whom, again: again)
  }

  func turnOn(who: ChatWho? = nil) {
    guard isIncluded, !isOn else { return }
    if let who {
      guard let owner = server.chatEnrollment else {
        say(String(localized: "Wait for your account to connect, then choose who can message you."))
        return
      }
      starting = Starting(owner: owner, who: who)
    }
    turn(true)
  }

  func turnOff() {
    starting = nil
    turn(false)
    Task { await files.forget() }
  }

  private func turn(_ on: Bool) {
    isOn = on
    defaults.set(on, forKey: Self.onKey)
    server.update(chat: on)
  }

  /// Sample data in or out; the real chats stand again after it.
  func show(sample: ChatState?) {
    guard isIncluded, isSample != (sample != nil) else { return }
    isSample = sample != nil
    state = sample ?? ChatState()
    isOn = isSample || defaults.bool(forKey: Self.onKey)
    run = nil
    github.show(sample: isSample ? ChatSample.items() : [:], people: isSample ? ChatSample.people : [:])
  }

  // MARK: What the server says

  func take(_ chat: HelperChat) {
    guard !isSample else { return }
    guard chat.state != .off else {
      // Nothing here goes to another server, or to this one for someone else.
      // Off before the server said who's here is only how every start begins.
      if state.people != nil {
        starting = nil
      }
      drafts = [:]
      pendingReplies = [:]
      posted = [:]
      replies = [:]
      github.reset()
      let left = state.outbox.flatMap(\.files) + waiting.values.joined().compactMap(\.ready)
      state = ChatState()
      keepUnsent()
      memo = ChatMemo()
      run = nil
      takesFiles = false
      waiting = [:]
      across = [:]
      cancelEchoes()
      sending.values.forEach { $0.task.cancel() }
      loading.values.forEach { $0.cancel() }
      Task {
        await files.forget(keepingUnsent: true)
        await files.release(left, gone: true)
      }
      return
    }
    let link: ChatState.Link = switch chat.state {
    case .connected: .connected
    case .unsupported: .unsupported
    case .suspended: .suspended
    default: .connecting
    }
    if state.link != link {
      state.link = link
    }
    if link == .connected, server.chatAccount != nil, let starting, starting.owner != enrollment {
      self.starting = nil
      state.pendingSettings = nil
      say(String(localized: "Check who can message you in Chat settings for this account."))
    }
    if link != .connected || chat.run != run {
      cancelEchoes()
    }
    let starts = chat.run != nil && chat.run != run && link == .connected
    if chat.run != run {
      if chat.run != nil {
        state.startRun()
      }
      // One that dropped before it was asked what this iPhone missed starts over with the next connection.
      run = starts ? chat.run : nil
      takesFiles = false
      Task { await files.startOver() }
    }
    let unnamed = state.people == nil
    // The connection has them, and closes each time the app leaves the screen: they stay known here meanwhile.
    if let given = chat.memo {
      if state.memoDevices != given.devices {
        state.memoDevices = given.devices
      }
      memo.take(given.keys, state.memo).map(apply)
    } else if link == .connected {
      // It has none that may lock anything now: whoever was just taken off could have the ones from before.
      _ = memo.take([], state.memo)
    }
    for line in chat.frames.split(separator: UInt8(ascii: "\n")) {
      ChatFrame.read(line).map { apply(memo.opened($0)) }
    }
    // The server passes over someone it has no GitHub name for, so they ask again once an admin gives it.
    if starts || unnamed && state.people != nil {
      begin()
    }
  }

  private func apply(_ frame: ChatFrame) {
    // Retaining every snapshot would copy the entire conversation dictionary on each frame of the initial load.
    let before: ChatState? = if case let .messages(page) = frame, state.caughtUp, page.before == nil {
      state
    } else {
      nil
    }
    let sent = state.apply(frame)
    switch frame {
    case let .state(people):
      takesFiles = people.room != nil
      if people.privacy.messages == starting?.who {
        starting = nil
      }
    case let .passed(token): Task { await files.passed(token) }
    case let .messages(page):
      if let before {
        announce(before, page)
      }
      for id in sent.keys {
        went.removeValue(forKey: id)?.cancel()
      }
      let there = sent.values.flatMap(\.files)
      if !there.isEmpty {
        there.forEach { across[$0.id] = nil }
        Task { await files.release(there) }
      }
      var changed = !sent.isEmpty
      for message in page.messages where pendingReplies[message.id] != nil || posted[message.id] != nil {
        guard message.from.id == me?.id, sent[message.id] != nil || outgoing(message.id) == nil else { continue }
        if message.deleted || message.posted != nil {
          pendingReplies[message.id] = nil
          posted[message.id] = nil
          replies[message.id] = nil
          changed = true
        } else if let review = pendingReplies[message.id], replies[message.id] == nil, let outgoing = sent[message.id] {
          guard outgoing.conversation == page.conversation, message.from.id == me?.id, message.thread == outgoing.thread, message.text == outgoing.text else {
            replies[message.id] = .interrupted(review)
            continue
          }
          replies[message.id] = .posting
          Task { await replyOnGitHub(outgoing, to: review) }
        }
      }
      if changed {
        keepUnsent()
      }
    case .caughtUp:
      restore()
      for (id, url) in posted {
        _ = server.send(chat: ChatAction.posted(id, url).line)
      }
      deliverWaiting()
    default: break
    }
  }

  /// Asks for what this iPhone missed, and says what turning chat on chose until the server keeps it. Which repositories people share, the
  /// Mac's chat tells the server: it can ask GitHub which are public.
  private func begin() {
    if let people = state.people, let starting, starting.owner == server.chatEnrollment, people.privacy.messages != starting.who {
      changeSettings { $0.privacy.messages = starting.who }
    }
    _ = server.send(chat: ChatAction.catchUp(state.conversations.values.filter { $0.change > 0 }.map { ($0.id, $0.change) }).line)
  }

  func changeSettings(wait: Duration = .seconds(10), _ change: (inout ChatPeople) -> Void = { _ in }) {
    guard var people = state.settings else { return }
    change(&people)
    guard act(.settings(people.privacy, people.notifications)) else { return }
    if let starting, starting.owner == server.chatEnrollment {
      self.starting?.who = people.privacy.messages
    }
    let pending = ChatState.PendingSettings(privacy: people.privacy, notifications: people.notifications)
    state.pendingSettings = pending
    Task { [weak self] in
      guard await (try? Task.sleep(for: wait)) != nil, let self, state.pendingSettings?.id == pending.id else { return }
      state.pendingSettings?.unconfirmed = true
    }
  }

  // MARK: Leaving the app

  /// What hadn't gone when the app was left, and whose it was: it mustn't go to another server, or as someone else.
  private struct Unsent: Codable {
    let server: String
    let account: UUID
    let from: Int64
    /// Where what's among them goes sealed.
    let memo: Set<UUID>
    let messages: [ChatOutgoing]
    let pendingReplies: [UUID: Review]?
    let posted: [UUID: String]?
  }

  private static let reminder = "chat-unsent"

  private var isOnItsWay: Bool {
    !isSample && (!loading.isEmpty || state.outbox.contains { !$0.unsent })
  }

  /// The app left the screen. What's on its way goes on for as long as iOS lets it, about half a minute, and only then `stop` closes the
  /// connection. What's left waits here for the next time, which a notification asks for.
  func leave(_ stop: @escaping @MainActor () -> Void) {
    isAway = true
    guard finishing == nil else { return }
    keepUnsent()
    guard isOnItsWay else {
      stop()
      return
    }
    remind()
    let going = Set(state.outbox.filter { !$0.unsent }.map(\.id))
    finishing = Task {
      let stay = background.begin { [weak self] in self?.finishing?.cancel() }
      while isOnItsWay, !Task.isCancelled {
        try? await Task.sleep(for: .milliseconds(200))
      }
      if isAway {
        stop()
        keepUnsent()
      }
      // One the server wouldn't take waits for its person as well.
      if !isAway || !state.outbox.contains(where: { going.contains($0.id) }) {
        forgetReminder()
      }
      finishing = nil
      background.end(stay)
    }
  }

  func comeBack() {
    isAway = false
    finishing?.cancel()
    forgetReminder()
  }

  private func keepUnsent() {
    // Until it caught up, what waits from last time isn't here yet.
    guard isRestored, !isSample else { return }
    let place = folder.appending(path: "unsent.json")
    if state.outbox.isEmpty, pendingReplies.isEmpty, posted.isEmpty {
      try? FileManager.default.removeItem(at: place)
    } else if let origin = server.chatServer, let account = server.chatAccount?.id, let from = me?.id {
      try? ChatFiles.make(folder)
      let unsent = Unsent(server: origin, account: account, from: from, memo: memo.conversations, messages: state.outbox, pendingReplies: pendingReplies, posted: posted)
      try? JSONEncoder().encode(unsent).write(to: place, options: .atomic)
    }
  }

  /// Takes what hadn't gone when iOS closed the app, but what the server has by now.
  private func restore() {
    guard !isRestored else { return }
    isRestored = true
    let kept = (try? Data(contentsOf: folder.appending(path: "unsent.json"))).flatMap { try? JSONDecoder().decode(Unsent.self, from: $0) }
    if let kept, kept.server == server.chatServer, kept.account == server.chatAccount?.id, kept.from == me?.id {
      memo.remember(kept.memo)
      // A previous run may already have reached GitHub. Only chat delivery can safely retry.
      for (id, review) in kept.pendingReplies ?? [:] {
        pendingReplies[id] = review
        replies[id] = .interrupted(review)
      }
      for (id, url) in kept.posted ?? [:] {
        posted[id] = url
        replies[id] = .posted(url)
      }
      let known = Set(state.outbox.map(\.id))
      let waiting = kept.messages.filter { outgoing in
        guard !known.contains(outgoing.id) else { return false }
        let chat = outgoing.conversation.flatMap { state.conversations[$0] } ?? outgoing.person.flatMap { state.conversation(with: $0) }
        guard let chat, let echo = state.message(outgoing.id, in: chat.id) else { return true }
        return !outgoing.confirmed(by: echo, in: chat)
      }
      state.outbox.insert(contentsOf: waiting, at: 0)
    }
    keepUnsent()
    let wanted = Set(state.outbox.flatMap(\.files).map(\.id) + waiting.values.joined().map(\.id))
    Task { await files.drop(but: wanted) }
  }

  /// Comes after iOS's time for this app is over, unless everything went or the app is open again by then.
  private func remind() {
    let going = state.outbox.filter { !$0.unsent }
    guard let message = going.first else { return }
    let name = message.conversation.flatMap { state.conversations[$0] }.map(state.place) ?? message.person.flatMap(state.person)?.github.login
    let content = UNMutableNotificationContent()
    content.title = String(localized: "Not sent yet")
    content.body = if going.count == 1, memo.has(message.conversation) {
      String(localized: "Open Shifting to finish adding a note to your memo.")
    } else if going.count == 1, let name {
      String(localized: "Open Shifting to finish sending your message to \(name).")
    } else {
      String(localized: "Open Shifting to finish sending your messages.")
    }
    content.sound = .default
    content.userInfo = message.conversation.map { ["chat": ["conversation": $0.uuidString]] } ?? [:]
    UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: Self.reminder, content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: 40, repeats: false)))
  }

  private func forgetReminder() {
    UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [Self.reminder])
    UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [Self.reminder])
  }

  // MARK: What you ask for

  /// Asks the server for one thing, and says whether it went; what changed comes back in `state`.
  @discardableResult
  func act(_ action: ChatAction) -> Bool {
    guard !isSample else {
      say(String(localized: "Sample data · nothing was sent"))
      return false
    }
    var action = action
    if case let .edit(id, text, _) = action {
      guard let edit = memo.edit(id, text) else {
        say(String(localized: "This note is still locked here."))
        return false
      }
      action = edit
    }
    guard server.send(chat: action.line) else {
      say(String(localized: "Not connected to \(host ?? String(localized: "your server")). Try again once it is."))
      return false
    }
    return true
  }

  /// Sends words, which show at once and stay in the outbox until the server sends them back.
  func send(_ message: ChatOutgoing, alsoOnGitHub review: Review? = nil) {
    guard !isSample else {
      say(String(localized: "Sample data · nothing was sent"))
      return
    }
    state.outbox.removeAll { $0.id == message.id }
    state.outbox.append(message)
    if let review {
      pendingReplies[message.id] = review
    }
    // A crash gives no warning, unlike leaving the app.
    keepUnsent()
    went.removeValue(forKey: message.id)?.cancel()
    deliverWaiting()
  }

  /// Sends one that didn't go once more, under the same ID, so the server keeps it once.
  func sendAgain(_ message: ChatOutgoing) {
    var again = message
    again.unsent = false
    again.why = nil
    again.sentAt = .now
    send(again)
  }

  /// Takes a message that didn't go off the outbox, and its files off the server.
  func discard(_ id: UUID) {
    let files = outgoing(id)?.files ?? []
    state.outbox.removeAll { $0.id == id }
    went.removeValue(forKey: id)?.cancel()
    pendingReplies[id] = nil
    replies[id] = nil
    sending[id]?.task.cancel()
    drop(files)
  }

  /// Leaves one file out of a message that's on its way.
  func leaveOut(_ file: ChatFile, of id: UUID) {
    state.leaveOut(file.id, of: id)
    if sending[id]?.file == file.id {
      sending[id]?.task.cancel()
    }
    drop([file])
  }

  private func drop(_ dropped: [ChatFile]) {
    keepUnsent()
    guard !dropped.isEmpty else { return }
    for file in dropped {
      across[file.id] = nil
      if takesFiles {
        _ = server.send(chat: ChatAction.dropFile(file.id).line)
      }
    }
    Task { await files.release(dropped, gone: true) }
  }

  private func outgoing(_ id: UUID) -> ChatOutgoing? {
    state.outbox.first { $0.id == id }
  }

  /// Sends all that waits, in the order it was written. A message written while a connection is new would otherwise overtake what waited for
  /// that connection, for everyone and for good.
  private func deliverWaiting() {
    for message in state.outbox where !message.unsent && went[message.id] == nil {
      if message.files.isEmpty {
        guard post(message) else { break }
        // Files take their time, and what's written after them goes on.
      } else if sending[message.id] == nil {
        Task { await sendFiles(message.id) }
      }
    }
  }

  /// Puts a message's files on the server, one after another, and then the message.
  private func sendFiles(_ id: UUID) async {
    guard sending[id] == nil else { return }
    defer { sending[id] = nil }
    let sealed = memo.has(outgoing(id)?.conversation)
    do {
      // Room is made for all of them first, so one too many shows before any has gone.
      try await eachFile(of: id) { [self] in across[$0.id] = try await files.start($0, sealed: sealed) }
      try await eachFile(of: id) { [self] file in
        try await files.send(file, sealed: sealed, from: across[file.id] ?? 0) { [weak self] in self?.across[file.id] = $0 }
      }
    } catch {
      // Not connected: they go on once this iPhone caught up.
      if state.link == .connected, let index = state.outbox.firstIndex(where: { $0.id == id }) {
        state.outbox[index].files.forEach { across[$0.id] = nil }
        state.outbox[index].unsent = true
        state.outbox[index].why = (error as? ChatFiles.Refused)?.why
        keepUnsent()
      }
      return
    }
    _ = outgoing(id).map(post)
  }

  /// One left out meanwhile isn't in the message any more, and the others go on without it.
  private func eachFile(of id: UUID, _ work: @escaping @MainActor (ChatFile) async throws -> Void) async throws {
    var done: Set<UUID> = []
    while let file = outgoing(id)?.files.first(where: { !done.contains($0.id) }) {
      done.insert(file.id)
      let task = Task { try await work(file) }
      sending[id] = (file.id, task)
      do {
        try await task.value
      } catch where task.isCancelled {}
    }
  }

  /// False while not connected: it goes once this iPhone caught up, or before the next one written.
  private func post(_ message: ChatOutgoing) -> Bool {
    // A note without the key to seal it waits for that, and nothing else for the note.
    guard let action = memo.has(message.conversation) ? memo.send(message) : .send(message) else { return true }
    guard server.send(chat: action.line) else { return false }
    went[message.id] = Task { [weak self, echo] in
      try? await echo()
      guard !Task.isCancelled, let self, state.link == .connected, let index = state.outbox.firstIndex(where: { $0.id == message.id }) else { return }
      state.outbox[index].unsent = true
      keepUnsent()
    }
    return true
  }

  private func cancelEchoes() {
    went.values.forEach { $0.cancel() }
    went = [:]
  }

  /// The page of messages before a number, in a thread or not.
  func load(_ conversation: ChatConversation, thread: UUID? = nil, before: Int = ChatLimits.newest) {
    guard !isSample, state.link == .connected else { return }
    if server.send(chat: ChatAction.older(conversation.id, thread: thread, before: before).line) {
      state.load(conversation.id, thread: thread)
    }
  }

  /// Asks for the messages with these words; `state` has them once they come.
  func search(_ query: String, within: UUID?, page: Int = 0) {
    if memo.has(within) {
      // The server can't look in it, and isn't told what for: `state` finds them, and this is what was looked for last.
      state.apply(.searched(ChatSearched(query: query, within: within, page: 0, hits: [], more: false)))
    } else if isSample {
      state.apply(.searched(ChatSample.search(query, within: within, in: state)))
    } else {
      act(.search(query, within: within, page: page))
    }
  }

  /// You have read up to here; while not connected, the next look at the chat says it.
  func read(_ conversation: ChatConversation, to number: Int) {
    guard !isSample, !conversation.isMemo, number > conversation.standing.members.first?.read ?? 0 else { return }
    _ = server.send(chat: ChatAction.read(conversation.id, number: number).line)
  }

  /// Only a single readable review comment gives the reply an unambiguous destination.
  func review(_ under: ChatMessage) -> Review? {
    guard !under.deleted, let account = isSample ? HostingAccount.sample : hosting?.github else { return nil }
    let comments = ChatLink.links(in: under.text).compactMap { link -> (ChatItem, Int64)? in
      if case let .comment(item, id) = link.kind {
        return (item, id)
      }
      return nil
    }
    guard comments.count == 1, let (item, id) = comments.first, let thread = github.comment(item, id: id)?.thread.id else { return nil }
    return Review(session: github.session, login: account.login, item: item, comment: id, thread: thread)
  }

  /// After chat confirms the message, check that neither the sign-in nor the thread changed while it waited.
  private func replyOnGitHub(_ message: ChatOutgoing, to target: Review) async {
    let id = message.id
    guard replies[id] == .posting else { return }
    guard !isSample, let conversation = message.conversation, let root = message.thread, let under = state.conversations[conversation]?.message(root),
          review(under) == target, let hosting, let account = hosting.github, let client = hosting.client(for: account) as? GitHubClient
    else {
      replies[id] = .interrupted(target)
      return
    }
    do {
      let result = try await client.reply(thread: target.thread, body: message.text)
      guard replies[id] == .posting else { return }
      guard let url = result else { throw HostingWriteError.unknown }
      replies[id] = .posted(url)
      posted[id] = url
    } catch HostingWriteError.unknown {
      if replies[id] == .posting {
        replies[id] = .interrupted(target)
      }
      return
    } catch {
      guard replies[id] == .posting else { return }
      replies[id] = .failed((error as? HostingWriteError).map(CommentSheet.failure) ?? error.localizedDescription)
    }
    pendingReplies[id] = nil
    keepUnsent()
    if let url = posted[id] {
      _ = server.send(chat: ChatAction.posted(id, url).line)
    }
  }

  func dismissInterruptedReply(_ id: UUID) {
    guard case .interrupted? = replies[id] else { return }
    pendingReplies[id] = nil
    replies[id] = nil
    keepUnsent()
  }

  // MARK: Files

  /// Whether files would reach a chat, and the room for them: a request holds words alone, and an older server takes none.
  func room(in conversation: ChatConversation?, with person: GitHubUser?) -> ChatRoom? {
    let arrives = conversation.map { $0.standing.status == .open } ?? (state.people?.friends.contains { $0.github.id == person?.id } == true)
    return arrives ? state.people?.room : nil
  }

  /// Adds files to what waits for these words, and says which can't go and why. They show at once, since one may still have to come from
  /// iCloud.
  func add(_ picked: [ChatComingFile], to key: String) async -> [ChatFileTrouble] {
    guard !isSample else {
      say(String(localized: "Sample data · nothing was sent"))
      return []
    }
    let fits = picked.prefix(ChatLimits.files - (waiting[key]?.count ?? 0))
    var troubles = fits.count < picked.count ? [ChatFileTrouble.tooMany] : []
    let added = fits.map { (file: ChatWaitingFile(name: $0.name), read: $0.read) }
    waiting[key, default: []] += added.map(\.file)
    // One after another: a photo takes a lot of memory while it's drawn.
    for (file, read) in added where waits(file.id, key) {
      do {
        let ready = try await Task.detached { try await ChatFileNotes.prepare(file.id, read()) }.value
        guard waits(file.id, key), let room = state.people?.room else { continue }
        let seal = memo.has(UUID(uuidString: key)) ? memo.seal(for: ready.file.id) : nil
        guard seal == nil || ready.file.sealed.size <= ChatLimits.file else { throw ChatFileTrouble.tooLarge(ready.file.name, ready.file.size) }
        guard ready.file.size <= room.most - room.used - (waiting[key] ?? []).reduce(0, { $0 + ($1.ready?.size ?? 0) }) else {
          // Full, or too full for one more.
          throw ChatFileTrouble(words: Double(room.used) > 0.98 * Double(room.most) ? String(localized: "You’ve used your \(ChatText.size(room.most)) on this server.")
            : String(localized: "That’s more than the \(ChatText.size(room.most - room.used)) you have left on this server."), room: true)
        }
        try await files.give(ready.file, ready.bytes, small: ready.small, seal: seal)
        guard let index = waiting[key]?.firstIndex(where: { $0.id == file.id }) else {
          await files.release([ready.file], gone: true)
          continue
        }
        waiting[key]?[index].ready = ready.file
      } catch {
        waiting[key]?.removeAll { $0.id == file.id }
        let trouble = error as? ChatFileTrouble ?? ChatFileTrouble(words: String(localized: "\(file.name) can’t be read. To send a folder, compress it first."))
        // Said once, however many it's true of.
        if !troubles.contains(trouble) {
          troubles.append(trouble)
        }
      }
    }
    return troubles
  }

  private func waits(_ id: UUID, _ key: String) -> Bool {
    waiting[key]?.contains { $0.id == id } == true
  }

  func leaveOut(waiting id: UUID, of key: String) {
    let left = waiting[key]?.first { $0.id == id }?.ready
    waiting[key]?.removeAll { $0.id == id }
    if let left {
      Task { await files.release([left], gone: true) }
    }
  }

  /// Takes what waits for these words, to go with them.
  func takeWaiting(_ key: String) -> [ChatFile] {
    (waiting.removeValue(forKey: key) ?? []).compactMap(\.ready)
  }

  /// Asks for a page of a chat's pictures or files, or of what you sent; `state` has it once it comes.
  func list(_ files: ChatFileList.Key, page: Int = 0) {
    if isSample {
      // Nothing comes or goes there.
      if state.files[files] == nil {
        state.apply(.listedFiles(ChatSample.files(files, in: state)))
      }
    } else if takesFiles, !memo.has(files.place) {
      // Those of the memo are listed from its notes.
      _ = server.send(chat: ChatAction.listFiles(files, page: page).line)
    }
  }

  /// A whole file, on this iPhone from now on. `across` says how far it is.
  func open(_ file: ChatFile) async throws -> URL {
    guard !isSample else {
      let place = URL.temporaryDirectory.appending(path: file.name)
      try Data((file.words?.start ?? "").utf8).write(to: place)
      return place
    }
    // A server without file support cannot issue a pass, however often we retry.
    guard state.people?.room != nil, (1 ... ChatLimits.file).contains(file.size) else { throw ChatFiles.Refused(status: 0) }
    let task = loading[file.id] ?? Task {
      defer {
        loading[file.id] = nil
        across[file.id] = nil
      }
      return try await files.open(file) { [weak self] in self?.across[file.id] = $0 }
    }
    loading[file.id] = task
    return try await task.value
  }

  func stopOpening(_ file: ChatFile) {
    loading[file.id]?.cancel()
  }

  private func pictureKey(_ person: Int64) -> String? {
    if isSample {
      return "sample \(person)"
    }
    guard let origin = server.chatServer, let account = server.chatAccount?.id, let from = me?.id else { return nil }
    return "\(origin) \(account) \(from) \(person)"
  }

  /// Whether someone's pictures wait until you ask to see them: always for people who aren't your friends, unless you said otherwise in
  /// Settings.
  func coversPictures(of person: Int64) -> Bool {
    guard let people = state.people, people.privacy.cover != false, person != me?.id else { return false }
    if let key = pictureKey(person), shown.contains(key) {
      return false
    }
    return !people.friends.contains { $0.github.id == person }
  }

  func showPictures(of person: Int64) {
    guard let key = pictureKey(person) else { return }
    shown.insert(key)
    defaults.set(Array(shown), forKey: Self.shownKey)
  }

  // MARK: Notifications

  /// The newest message to tell of: from the other in a direct conversation that isn't muted, or that they came with this person's
  /// invite; in a group, one that reaches this person, muted or not, or any other outside its threads when they asked for every message,
  /// but none of someone they blocked. What waited before this iPhone first caught up only counts as unread.
  static func wanted(_ before: ChatState, _ state: ChatState, _ page: ChatPage) -> ChatMessage? {
    guard state.caughtUp, before.caughtUp, page.before == nil, let conversation = state.conversations[page.conversation], conversation.standing.status == .open,
          let notifications = state.people?.notifications, let me = conversation.standing.members.first else { return nil }
    let muted = conversation.standing.muted
    let seen = max(before.conversations[page.conversation]?.latest ?? 0, me.read ?? 0)
    return page.messages.last { message in
      message.number > seen && !message.deleted && message.work == nil && message.from.id != me.github.id && (message.event == nil || message.event == .joined && conversation.topic == nil)
        && state.kept(message, in: conversation) != .blocked
        && (conversation.topic == nil ? notifications.direct && !muted
          : message.reaches.contains(me.github.id) ? notifications.mentions : notifications.groups && !muted && message.thread == nil)
    }
  }

  /// A banner for it, unless its chat is on screen; the server pushes only while chat isn't connected here.
  private func announce(_ before: ChatState, _ page: ChatPage) {
    announceWork(before, page)
    guard let message = Self.wanted(before, state, page), !onScreen.values.contains(page.conversation), let conversation = state.conversations[page.conversation] else { return }
    let content = UNMutableNotificationContent()
    let group = conversation.topic.flatMap { state.groups[$0.group]?.name }
    content.title = group.map { String(localized: "\(message.from.login) in \($0)") } ?? message.from.login
    let showsText = state.people?.notifications.showText == true && state.kept(message, in: conversation) == nil
    content.body = message.event == .joined ? ChatMessage.came : showsText ? String((message.text.isEmpty ? message.words : message.text).prefix(500)) : String(localized: "New message")
    content.sound = .default
    content.threadIdentifier = page.conversation.uuidString.lowercased()
    content.userInfo = ["chat": ["conversation": page.conversation.uuidString, "message": message.id.uuidString]]
    UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: message.id.uuidString.lowercased(), content: content, trigger: nil))
  }

  /// What came of work that someone showed how far it was, for whom it was: its end alone notifies.
  static func news(_ before: ChatState, _ state: ChatState, _ page: ChatPage) -> [(message: ChatMessage, from: String, text: String)] {
    guard state.caughtUp, before.caughtUp, page.before == nil, let conversation = state.conversations[page.conversation], conversation.standing.status == .open,
          let notifications = state.people?.notifications, conversation.topic == nil ? notifications.direct && !conversation.standing.muted : notifications.mentions else { return [] }
    return page.messages.compactMap { message in
      guard state.kept(message, in: conversation) != .blocked, let news = conversation.says(message)?.news(since: before.message(message.id, in: page.conversation)?.work) else { return nil }
      return (message, news.from, news.text)
    }
  }

  private func announceWork(_ before: ChatState, _ page: ChatPage) {
    guard !onScreen.values.contains(page.conversation), let conversation = state.conversations[page.conversation] else { return }
    for (message, from, text) in Self.news(before, state, page) {
      let content = UNMutableNotificationContent()
      content.title = conversation.topic.flatMap { state.groups[$0.group]?.name }.map { String(localized: "\(from) in \($0)") } ?? from
      // It says no one's words.
      content.body = text
      content.sound = .default
      content.threadIdentifier = page.conversation.uuidString.lowercased()
      content.userInfo = ["chat": ["conversation": page.conversation.uuidString, "message": message.id.uuidString]]
      UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: message.id.uuidString.lowercased(), content: content, trigger: nil))
    }
  }

  /// The conversation a chat notification names, pushed by the server or shown by this app.
  nonisolated static func conversation(fromNotification userInfo: [AnyHashable: Any]) -> UUID? {
    ((userInfo["chat"] as? [String: Any])?["conversation"] as? String).flatMap(UUID.init(uuidString:))
  }

  /// Opens the chat a tapped notification names. One for an account whose chat this iPhone doesn't have on yet turns it on.
  func open(notified conversation: UUID) {
    guard isIncluded, !isSample else { return }
    turnOn()
    opening = .chat(conversation)
  }

  /// Takes a chat's banners off the lock screen and Notification Center, once it's read.
  func clearNotifications(_ conversation: UUID) {
    let center = UNUserNotificationCenter.current()
    Task {
      let read = await center.deliveredNotifications().filter { Self.conversation(fromNotification: $0.request.content.userInfo) == conversation }
      center.removeDeliveredNotifications(withIdentifiers: read.map(\.request.identifier))
    }
  }
}

/// A file to add, known by its name until it's read.
struct ChatComingFile: Sendable {
  let name: String
  let read: @Sendable () async throws -> ChatPicked
}

/// A file that waits over the words; it's `ready` once what goes is made.
struct ChatWaitingFile: Identifiable, Equatable {
  let id = UUID()
  let name: String
  var ready: ChatFile?
}

/// A page of the Chats tab.
enum ChatsRoute: Hashable {
  /// A direct chat or a group's topic.
  case chat(UUID)
  /// The direct chat with a person, by GitHub ID, which one with no messages yet has too.
  case person(Int64)
  case thread(conversation: UUID, message: UUID)
  case requests
  case add
  case group(UUID)
  case join(code: String)
  /// The messages in a direct chat, or in all of a group's topics.
  case search(UUID)
  /// What's pinned in a direct chat or a topic.
  case pins(UUID)
  /// The pictures and files in a direct chat, or in all of a group's topics.
  case files(UUID)
}
