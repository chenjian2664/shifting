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

/// Someone you may be writing to, with how many repositories you share when the server said.
struct KnownPerson: Equatable, Identifiable {
  let github: GitHubUser
  var shared: Int?
  /// Whether a friend request would reach them, when a search said.
  var askable: Bool?

  var id: Int64 {
    github.id
  }
}

/// Why a message is kept from you until you ask to see it: what became of your report of it, your block of someone in a group, or its words.
enum ChatKept: Equatable {
  case reported(ChatReported.Standing), blocked, offensive

  /// In the message's place.
  var words: String {
    switch self {
    case .reported(.waiting): String(localized: "You reported this message. An admin will look at it.")
    case .reported(.left): String(localized: "You reported this message. An admin looked and left it.")
    case .reported(.suspended): String(localized: "You reported this message. An admin suspended their account.")
    case .blocked: String(localized: "You blocked them.")
    case .offensive: String(localized: "This may be offensive.")
    }
  }
}

/// A person or a group in the list. A group opens at General, and stands for all its topics: the one written in last, and what's
/// unread in any. `named` is the topic the name typed is of, when it isn't the group's.
struct ListedChat: Identifiable {
  let conversation: ChatConversation
  let name: String
  var group: ChatGroup?
  let latest: ChatConversation
  /// What you're sending there now.
  var going: ChatOutgoing?
  /// Its last words on one line, in a group with who said them, and since when they stand there.
  let preview: String
  var at: Date?
  /// How someone's work stands that the line is about.
  var tone: ChatWorkWords.Tone?
  let unread: Int
  var named: ChatConversation?

  var id: UUID {
    conversation.id
  }

  var pinned: Bool {
    group?.pinned ?? conversation.standing.pinned
  }

  var muted: Bool {
    group?.muted ?? conversation.standing.muted
  }
}

enum ChatFilter: CaseIterable {
  case all, unread, people, groups

  var label: String {
    switch self {
    case .all: String(localized: "All")
    case .unread: String(localized: "Unread")
    case .people: String(localized: "People")
    case .groups: String(localized: "Groups")
    }
  }
}

extension ChatConversation {
  /// The other person of a direct conversation; you come first. Your memo has none.
  var other: GitHubUser? {
    isMemo ? nil : standing.members.last?.github
  }

  /// What calls for you: every unread message, or in a muted chat those that reach you.
  var calls: Int {
    standing.muted ? standing.mentions : standing.unread
  }

  /// What was said here is gone, where chat isn't kept for good. Two people's chat starts with its first message, and a topic counts its own.
  fileprivate var isEmptied: Bool {
    messages.isEmpty && topic?.last != 0
  }

  /// A new topic waits for its first message at the top. Work that goes on leaves its chat where it is: it would move up with each step.
  fileprivate var lastAt: Int64 {
    guard let last = messages.last?.sentAt else { return isEmptied ? 0 : .max }
    return topic == nil ? messages.reduce(last) { max($0, $1.work?.end == nil ? 0 : $1.workAt) } : last
  }

  /// What stands for a chat in the list: between two people how far someone's work is while it goes on, or how it ended where nothing was said
  /// since; else its last words. In a group so much goes on that only words count.
  fileprivate var stands: (message: ChatMessage, at: Int64)? {
    let words = messages.last { $0.work == nil }.map { (message: $0, at: $0.sentAt) }
    if let words, topic != nil {
      return words
    }
    let works = messages.filter { $0.work != nil }.map { (message: $0, at: $0.workAt) }
    return works.last { $0.message.work?.goesOn == true } ?? (works + (words.map { [$0] } ?? [])).max { $0.at < $1.at }
  }

  /// What the work a message shows says to this person; nil for any other message.
  func says(_ message: ChatMessage, in group: ChatGroup? = nil) -> ChatWorkWords? {
    message.deleted ? nil : message.work.map {
      ChatWorkWords(from: message.from, work: $0, you: me?.id ?? 0, others: group?.people.map(\.github) ?? standing.members.dropFirst().map(\.github))
    }
  }
}

extension ChatMessage {
  /// Since when the work it shows stands as it does: as the server saw it, or by the clock of its Mac, which may be ahead of the server's.
  fileprivate var workAt: Int64 {
    guard let work else { return sentAt }
    if let end = work.end, end.how == .unshared {
      return end.at
    }
    return work.awaySince ?? min(editedAt ?? sentAt, work.end?.at ?? work.now?.since ?? sentAt)
  }

  /// What it says on one line, without Markdown's marks, or what its files are when it says nothing.
  var words: String {
    deleted ? String(localized: "Message deleted") : text.isEmpty ? files.map(ChatText.inShort) ?? "" : ChatText.words(text)
  }

  /// That someone came to the server with your code, where their name stands beside it.
  static let came = String(localized: "Joined with your code")

  /// What someone did in a chat instead of saying something, as a line in it. Between two people, whoever joined came to the server with
  /// the other's code.
  func eventText(you: GitHubUser?, between: Bool) -> String {
    let yours = from.id == you?.id
    let who = yours ? String(localized: "You") : from.login
    return switch event {
    case .joined where between: yours ? String(localized: "You joined with \(text)’s code") : String(localized: "\(who) joined with your code")
    case .joined: text.isEmpty ? String(localized: "\(who) joined with a link") : String(localized: "\(who) joined with a link from \(text)")
    case .added: String(localized: "\(who) added \(text.components(separatedBy: ", ").map { $0 == you?.login ? String(localized: "you") : $0 }.joined(separator: ", "))")
    case .removed: String(localized: "\(who) removed \(text)")
    case .renamed: String(localized: "\(who) changed the name to \(text)")
    case .pinned: String(localized: "\(who) pinned a message")
    case .left, nil: String(localized: "\(who) left")
    }
  }
}

extension ChatState {
  /// The conversations between two people; the others are a group's topics, and your memo.
  private var direct: [ChatConversation] {
    conversations.values.filter { $0.topic == nil && !$0.isMemo }
  }

  func conversation(with person: Int64) -> ChatConversation? {
    direct.first { $0.other?.id == person }
  }

  /// A group's topics: General, then the one written in last.
  func topics(of group: ChatGroup) -> [ChatConversation] {
    let others = conversations.values.filter { $0.topic?.group == group.id && $0.id != group.general }.sorted { $0.lastAt > $1.lastAt }
    return (conversations[group.general].map { [$0] } ?? []) + others
  }

  /// Someone the server told you of, or who's in your conversation or group, which don't say what you share.
  func person(_ id: Int64) -> KnownPerson? {
    let told = [people?.friends ?? [], (people?.incoming ?? []).map(\.person), (people?.outgoing ?? []).map(\.person), people?.blocked ?? []].joined()
    if let known = told.first(where: { $0.github.id == id }) {
      return KnownPerson(github: known.github, shared: known.shared)
    }
    if let found = found?.people.first(where: { $0.github.id == id }) {
      return KnownPerson(github: found.github, shared: found.shared)
    }
    return (groups.values.flatMap(\.people).first { $0.github.id == id }?.github ?? conversation(with: id)?.other).map { KnownPerson(github: $0) }
  }

  /// Why a message is kept from you, by the same rules as the Mac's `hiddenBy`; nil for one you see as it is.
  func kept(_ message: ChatMessage, in conversation: ChatConversation?) -> ChatKept? {
    let from = message.from.id
    guard !message.deleted, message.event == nil, from != conversation?.me?.id else { return nil }
    return kept(message.id, from: from, checkBlock: conversation == nil || conversation?.topic != nil, offensive: message.offensive)
  }

  /// A gallery may still hold a blocked sender's files or have no copy of the original message.
  func kept(_ shared: ChatSharedFile) -> ChatKept? {
    guard conversations[shared.conversation]?.me?.id != shared.from.id else { return nil }
    return kept(shared.message, from: shared.from.id, checkBlock: true, offensive: message(shared.message, in: shared.conversation)?.offensive)
  }

  private func kept(_ id: UUID, from: Int64, checkBlock: Bool, offensive: Bool?) -> ChatKept? {
    guard let people else { return nil }
    if let reported = people.reported?.first(where: { $0.message == id }) {
      return .reported(reported.standing)
    }
    if checkBlock, people.blocked.contains(where: { $0.github.id == from }) {
      return .blocked
    }
    return covers(offensive, from: from) ? .offensive : nil
  }

  func kept(_ request: ChatRequest) -> ChatKept? {
    covers(request.offensive, from: request.person.github.id) ? .offensive : nil
  }

  /// Whether words that may be offensive are covered, coming from this person.
  func covers(_ offensive: Bool?, from person: Int64) -> Bool {
    offensive == true && people?.privacy.cover != false && people?.friends.contains { $0.github.id == person } == false
  }

  /// Whether you can report someone, or that message of theirs: to an admin who isn't them, and once.
  func canReport(_ person: Int64, message: UUID? = nil) -> Bool {
    people?.admins?.contains { $0 != person } == true && people?.reported?.contains { $0.message == message } != true
  }

  /// A chat's last words on one line, in a group with who said them: those `going` there now, as files can take a while. What files are
  /// says more there than what was said about them.
  func preview(_ conversation: ChatConversation, going: ChatOutgoing? = nil) -> String {
    if let going {
      return String(localized: "You: \(going.files.isEmpty ? ChatText.words(going.text) : ChatText.inShort(going.files))")
    }
    guard let last = conversation.stands?.message else { return nothing(in: conversation, yet: conversation.topic == nil ? "" : String(localized: "No messages yet")) }
    if let says = conversation.says(last), kept(last, in: conversation) == nil {
      return led(says.line.words, last, in: conversation)
    }
    if last.event != nil {
      let between = conversation.topic == nil
      return between && last.event == .joined && last.from.id != conversation.me?.id ? ChatMessage.came : last.eventText(you: conversation.me, between: between)
    }
    let words = kept(last, in: conversation)?.words ?? (last.deleted ? nil : last.files.map(ChatText.inShort)) ?? last.words
    return last.from.id == conversation.me?.id ? String(localized: "You: \(words)") : led(words, last, in: conversation)
  }

  /// With who said it, where that could be anyone.
  private func led(_ words: String, _ message: ChatMessage, in conversation: ChatConversation) -> String {
    conversation.topic == nil || message.from.id == conversation.me?.id ? words : "\(message.from.login): \(words)"
  }

  /// Since when a chat's line in the list stands there, and how the work stands that it's about.
  private func stood(_ conversation: ChatConversation, _ going: ChatOutgoing?) -> Date? {
    going?.sentAt ?? conversation.stands.map { Date(milliseconds: $0.at) }
  }

  private func tone(_ conversation: ChatConversation, _ going: ChatOutgoing?) -> ChatWorkWords.Tone? {
    guard going == nil, let last = conversation.stands?.message, kept(last, in: conversation) == nil else { return nil }
    return conversation.says(last)?.line.tone
  }

  /// What a chat without a message says: that nothing came `yet`, or that what did is gone.
  func nothing(in conversation: ChatConversation?, yet: String) -> String {
    guard let days = people?.chatDays, conversation?.isEmptied == true else { return yet }
    return String(localized: "No messages in the last \(ChatText.span(days))")
  }

  /// Message requests, which wait with the friend requests instead of in the list.
  var messageRequests: [ChatConversation] {
    conversations.values.filter { $0.standing.status == .request }.sorted { $0.lastAt > $1.lastAt }
  }

  /// What waits for you: what calls for you in each chat, and each request.
  var waiting: Int {
    conversations.values.reduce(people?.incoming.count ?? 0) { $0 + ($1.standing.status == .request ? 1 : $1.calls) }
  }

  /// The chats a list shows, newest first, by the name typed; a group also goes by its topics' names.
  func list(_ filter: ChatFilter, typed: String) -> [ListedChat] {
    let name = typed.trimmingCharacters(in: .whitespaces)
    let people = filter == .groups ? [] : direct.filter { $0.standing.status != .request }
      .map { chat -> ListedChat in
        let going = going(to: [chat])
        return ListedChat(conversation: chat, name: chat.other?.login ?? "", latest: chat, going: going, preview: preview(chat, going: going), at: stood(chat, going), tone: tone(chat, going), unread: chat.standing.unread)
      }
    let grouped = filter == .people ? [] : groups.values.compactMap { group -> ListedChat? in
      let topics = topics(of: group)
      guard let general = topics.first, general.id == group.general else { return nil }
      let latest = topics.filter { !$0.messages.isEmpty }.max { $0.lastAt < $1.lastAt } ?? general
      let going = going(to: topics)
      return ListedChat(conversation: general, name: group.name, group: group, latest: latest, going: going, preview: preview(latest, going: going), at: stood(latest, going),
                        tone: tone(latest, going), unread: topics.reduce(0) { $0 + $1.calls })
    }
    return (people + grouped).compactMap { chat -> ListedChat? in
      guard filter != .unread || chat.unread > 0 else { return nil }
      if name.isEmpty || chat.name.localizedCaseInsensitiveContains(name) {
        return chat
      }
      guard let topic = chat.group.map(topics)?.first(where: { $0.topic?.name.localizedCaseInsensitiveContains(name) == true }) else { return nil }
      var named = chat
      named.named = topic
      return named
    }
    .sorted { ($0.latest.lastAt, $0.name) > ($1.latest.lastAt, $1.name) }
  }

  func going(to conversations: [ChatConversation]) -> ChatOutgoing? {
    outbox.last { waiting in !waiting.unsent && conversations.contains { $0.id == waiting.conversation } }
  }

  /// Where a chat's files are listed: a direct chat, or all of a group's topics.
  func placeOfFiles(_ conversation: UUID) -> UUID {
    conversations[conversation]?.topic?.group ?? conversation
  }

  /// The files of the messages held there, after whose coming or going its lists are asked for again. Another reaction to one changes nothing in them.
  func filesHeld(in place: UUID) -> Set<UUID> {
    Set(conversations.values.filter { placeOfFiles($0.id) == place }.flatMap(\.messages).flatMap { $0.files ?? [] }.map(\.id))
  }

  /// A message by its ID, in a thread or not.
  func message(_ id: UUID, in conversation: UUID) -> ChatMessage? {
    let held = conversations[conversation]
    return held?.message(id) ?? held?.threads.values.lazy.flatMap(\.messages).first { $0.id == id }
  }

  /// The chat a message is in: whom it's with, or the group and the topic, or your memo.
  func place(of conversation: ChatConversation) -> String {
    guard let topic = conversation.topic else { return conversation.isMemo ? ChatMemo.name : conversation.other?.login ?? "" }
    return "\(groups[topic.group]?.name ?? String(localized: "Group")) · \(topic.tab)"
  }

  /// Friends you have no chat with yet, by the name typed.
  func friendsWithoutChat(typed: String) -> [ChatPerson] {
    let name = typed.trimmingCharacters(in: .whitespaces)
    return (people?.friends ?? []).filter { friend in
      conversation(with: friend.github.id) == nil && (name.isEmpty || friend.github.login.localizedCaseInsensitiveContains(name))
    }
  }

  /// People here a typed username could mean: the ones the server found, and the ones you know here already, whom it leaves out when
  /// they can't be searched for.
  // ponytail: someone it leaves out counts no shared repositories unless they're a friend or a request.
  func peopleHere(_ login: String) -> [KnownPerson] {
    let found = (found?.people ?? []).map { KnownPerson(github: $0.github, shared: $0.shared, askable: $0.askable) }
    let told = ((people?.friends ?? []) + (people?.incoming ?? []).map(\.person) + (people?.outgoing ?? []).map(\.person))
      .map { KnownPerson(github: $0.github, shared: $0.shared) }
    var seen: Set<Int64> = []
    return (found + told + direct.compactMap(\.other).map { KnownPerson(github: $0) }).filter {
      $0.github.login.localizedCaseInsensitiveContains(login) && seen.insert($0.id).inserted
    }
  }
}

extension ChatStanding.Topic {
  /// What its tab says: the number of the pull request or issue it's about, so more topics fit, or its own words.
  var tab: String {
    ChatLink.topic(name).map { "#\($0.item.number)" } ?? name
  }
}

/// A message, or what happened on GitHub, in the order it's drawn, under the dividers that come before it.
struct ChatRow: Identifiable {
  let id: UUID
  let from: GitHubUser
  let text: String
  var files: [ChatFile] = []
  let replyTo: UUID?
  let thread: UUID?
  let sentAt: Date
  /// As the server has it; nil while it's on its way.
  let message: ChatMessage?
  let outgoing: ChatOutgoing?
  /// What happened on GitHub at this time, in a message's place.
  var review: ChatReview?
  /// The day changed since the message before.
  var day: String?
  /// The first one you hadn't read as you opened the chat.
  var isNew = false
  /// From the same person soon after their last, so it goes without its head. A thread's first reply keeps it, under the message above.
  var continued = false

  private static let sameBreath: TimeInterval = 5 * 60

  /// Its place on the page, the same each time it's drawn.
  var key: String {
    review?.id ?? id.uuidString
  }

  private var isSaid: Bool {
    review == nil && message?.event == nil
  }

  /// What it says on one line, without Markdown's marks, or what its files are when it says nothing.
  var words: String {
    text.isEmpty ? ChatText.inShort(files) : ChatText.words(text)
  }

  /// One of its files, as a chat's lists have it. `under` is the number of the message whose thread it's in.
  func shared(_ file: ChatFile, in conversation: UUID, under: Int?) -> ChatSharedFile? {
    message.map { ChatSharedFile(file: file, conversation: conversation, message: $0.id, number: $0.number, thread: $0.thread, under: $0.thread == nil ? nil : under, from: $0.from, sentAt: $0.sentAt) }
  }

  static func row(_ message: ChatMessage) -> ChatRow {
    ChatRow(id: message.id, from: message.from, text: message.text, files: message.files ?? [], replyTo: message.replyTo, thread: message.thread, sentAt: Date(milliseconds: message.sentAt), message: message, outgoing: nil)
  }

  /// `reviews` come in order of time, each before the first message after it.
  static func rows(_ messages: [ChatMessage], reviews: [ChatReview] = [], outbox: [ChatOutgoing], me: GitHubUser, readTo: Int, now: Date = .now) -> [ChatRow] {
    var happened = reviews.map {
      ChatRow(id: UUID(), from: GitHubUser(id: 0, login: $0.verdict.actor), text: "", replyTo: nil, thread: nil, sentAt: $0.verdict.at, message: nil, outgoing: nil, review: $0)
    }[...]
    var rows: [ChatRow] = []
    for message in messages.map(row) {
      let earlier = happened.prefix { $0.sentAt < message.sentAt }
      happened = happened.dropFirst(earlier.count)
      rows += earlier + [message]
    }
    rows += happened + outbox.map { ChatRow(id: $0.id, from: me, text: $0.text, files: $0.files, replyTo: $0.replyTo, thread: $0.thread, sentAt: $0.sentAt, message: nil, outgoing: $0) }
    var marked = false
    for index in rows.indices {
      let row = rows[index]
      let before = index > 0 ? rows[index - 1] : nil
      if before.map({ !Calendar.current.isDate($0.sentAt, inSameDayAs: row.sentAt) }) ?? true {
        rows[index].day = ChatTime.day(row.sentAt, now: now)
      }
      if !marked, let message = row.message, message.number > readTo, row.from.id != me.id, message.event == nil, message.work == nil {
        rows[index].isNew = true
        marked = true
      }
      if let before, rows[index].day == nil, !rows[index].isNew {
        rows[index].continued = before.from.id == row.from.id && before.thread == row.thread && row.replyTo == nil && row.isSaid && before.isSaid
          && row.sentAt.timeIntervalSince(before.sentAt) < sameBreath
      }
    }
    return rows
  }
}

enum ChatTime {
  private static func daysAgo(_ date: Date, now: Date) -> Int {
    let calendar = Calendar.current
    return calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day ?? 0
  }

  private static func dated(_ date: Date, now: Date) -> String {
    let format = Date.FormatStyle.dateTime.month(.abbreviated).day()
    return date.formatted(Calendar.current.isDate(date, equalTo: now, toGranularity: .year) ? format : format.year())
  }

  /// The day a message came, over the first of that day.
  static func day(_ date: Date, now: Date = .now) -> String {
    switch daysAgo(date, now: now) {
    case ...0: String(localized: "Today")
    case 1: String(localized: "Yesterday")
    case ..<7: date.formatted(.dateTime.weekday(.wide))
    default: dated(date, now: now)
    }
  }

  static func clock(_ date: Date) -> String {
    date.formatted(date: .omitted, time: .shortened)
  }

  /// When a chat's last message came: its time today, else its day.
  static func listed(_ date: Date, now: Date = .now) -> String {
    switch daysAgo(date, now: now) {
    case ...0: clock(date)
    case 1: String(localized: "Yesterday")
    case ..<7: date.formatted(.dateTime.weekday(.abbreviated))
    default: dated(date, now: now)
    }
  }
}

enum ChatText {
  private static let marks = [
    (#"^ {0,3}(?:`{3,}|~{3,}).*$"#, " "), (#"!?\[([^\[\]\n]+)\]\([^()\s]*\)"#, "$1"), (#"^[ \t]*(?:#{1,6}|>|[-*+])(?=\s)"#, ""),
    (#"(\*\*|__|~~|(?<!`)`+(?!`))(?=\S)((?:(?!\1)[\s\S])*\S)\1"#, "$2"),
    (#"(?<![\p{L}\p{N}*_])([*_])(?=\S)([^*_\n]*\S)\1(?![\p{L}\p{N}*_])"#, "$2"),
  ].map { (try! NSRegularExpression(pattern: $0, options: .anchorsMatchLines), $1) }

  /// A message on one line without Markdown's marks, in the same rules as the Mac's `wordsOf`. Whatever it holds is read in one pass,
  /// since the screen waits for it.
  // ponytail: the common marks, found by pattern, since the message itself is drawn in full; a real parse once a line reads wrong.
  static func words(_ text: String) -> String {
    let plain = marks.reduce(text) { text, mark in mark.0.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: mark.1) }
    return ChatLink.withNumbers(plain).split(whereSeparator: \.isWhitespace).joined(separator: " ")
  }

  static func inCommon(_ shared: Int) -> String {
    switch shared {
    case 0: String(localized: "No repositories in common")
    case 1: String(localized: "1 repository in common")
    default: String(localized: "\(shared) repositories in common")
    }
  }

  static func people(_ count: Int) -> String {
    count == 1 ? String(localized: "1 person") : String(localized: "\(count) people")
  }

  /// How long chat is kept, as people say it: 90 days are 3 months.
  static func span(_ days: Int) -> String {
    if days % 365 == 0 {
      return days == 365 ? String(localized: "1 year") : String(localized: "\(days / 365) years")
    }
    guard days % 30 == 0 else { return String(localized: "\(days) days") }
    return days == 30 ? String(localized: "1 month") : String(localized: "\(days / 30) months")
  }

  /// Without what a paste may carry that the server turns away.
  static func cleaned(_ text: String) -> String {
    withoutControls(text).trimmingCharacters(in: .whitespacesAndNewlines)
  }

  /// A GitHub username, as typed or from a profile's address.
  static func login(_ typed: String) -> String? {
    typed.trimmingCharacters(in: .whitespaces).wholeMatch(of: /(?:(?:https?:\/\/)?(?:www\.)?github\.com\/)?@?([a-z0-9][a-z0-9-]{0,38})\/?/.ignoresCase())
      .map { String($0.1) }
  }

  /// A group's link, as an admin copies it, and the code in one.
  static func groupLink(_ code: String) -> URL? {
    URL(string: "shifting://group/\(code)")
  }

  static func joinCode(_ text: String) -> String? {
    text.firstMatch(of: /shifting:\/\/group\/([A-Za-z0-9_-]{22})(?![A-Za-z0-9_-])/.ignoresCase()).map { String($0.1) }
  }
}
