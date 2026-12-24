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

/// This person's memo on this iPhone: what it's sealed with, and what its files are, which the server that keeps them doesn't know. The
/// Mac's `memo.ts` does the same by the same rules.
struct ChatMemo {
  static let name = String(localized: "Memo")

  /// What a note says before it's sealed.
  private struct Note: Codable {
    let text: String
    var files: [ChatFile]?
  }

  /// Of what files say, in one note, as the server has it for any message; the rest go without theirs.
  private static let mostWords = 4 * ChatLimits.start

  /// The first one seals; any of them opens.
  private var keys: [Data] = []
  /// What was once the memo's goes sealed or not at all, whatever the server says of it later.
  private(set) var conversations: Set<UUID> = []
  /// The files of each note that's open here.
  private var notes: [UUID: [ChatFile]] = [:]
  private var locked: Set<UUID> = []
  private var files: [UUID: ChatFile] = [:]

  /// Without a key there's no memo here, and nothing can go in it.
  var isReady: Bool {
    !keys.isEmpty
  }

  func has(_ conversation: UUID?) -> Bool {
    conversation.map(conversations.contains) == true
  }

  /// The keys this iPhone has now. New ones may open notes held here that were locked, which come back as news.
  mutating func take(_ given: [Data], _ memo: ChatConversation?) -> ChatFrame? {
    let known = keys
    keys = given
    guard let memo, !given.allSatisfy(known.contains) else { return nil }
    let messages = (memo.messages + (memo.past?.messages ?? []) + memo.pins.map(\.message)).filter { $0.sealed != nil }
    return messages.isEmpty ? nil : opened(.messages(ChatPage(conversation: memo.id, messages: messages, gap: false)))
  }

  /// What was the memo's when the app was last left.
  mutating func remember(_ kept: Set<UUID>) {
    conversations.formUnion(kept)
  }

  /// What the server says, with the memo's notes open.
  mutating func opened(_ frame: ChatFrame) -> ChatFrame {
    switch frame {
    case var .state(people):
      if let memo = people.memo {
        conversations.insert(memo.conversation)
      }
      if !isReady {
        people.memo = nil
      }
      return .state(people)
    case var .messages(page) where has(page.conversation):
      let came = page.messages.count
      page.messages = page.messages.compactMap { open($0) }
      page.skipped = came - page.messages.count
      return .messages(page)
    case let .pins(pins) where has(pins.conversation):
      return .pins(ChatPins(conversation: pins.conversation, pins: pins.pins.compactMap { pin in
        open(pin.message).flatMap { $0.deleted ? nil : .init(message: $0, by: pin.by, at: pin.at) }
      }))
    case var .listedFiles(list):
      for index in list.files.indices where has(list.files[index].conversation) {
        let file = list.files[index].file
        list.files[index].file = files[file.id] ?? ChatFile(id: file.id, name: String(localized: "A file in your memo"), size: file.size)
        list.files[index].to = Self.name
      }
      return .listedFiles(list)
    default:
      return frame
    }
  }

  /// One that no key here opens stays sealed. One that never was isn't their own: whoever runs the server could have put it there.
  private mutating func open(_ message: ChatMessage) -> ChatMessage? {
    guard !message.deleted else { return message }
    guard let sealed = message.sealed else { return nil }
    guard let note = Data(base64Encoded: sealed).flatMap({ Memo.open($0, as: .message, id: message.id, with: keys) }).flatMap({ try? JSONDecoder().decode(Note.self, from: $0) }) else {
      locked.insert(message.id)
      return message
    }
    // One can be taken back alone, which the server knows and the note doesn't.
    let there = note.files?.filter { file in message.files?.contains { $0.id == file.id } == true } ?? []
    locked.remove(message.id)
    notes[message.id] = there
    there.forEach { files[$0.id] = $0 }
    var open = message
    open.sealed = nil
    open.text = note.text
    open.files = there.isEmpty ? nil : there
    open.deleted = note.text.isEmpty && there.isEmpty
    return open
  }

  /// A note as the server gets it; nil without a key to seal it with.
  func send(_ note: ChatOutgoing) -> ChatAction? {
    seal(note.id, note.text, note.files).map { .send(note, sealed: $0) }
  }

  /// New words for a note, as the server gets them, or as they are for a message of someone's chat; nil for a note still locked here.
  func edit(_ id: UUID, _ text: String) -> ChatAction? {
    guard let files = notes[id] else { return locked.contains(id) ? nil : .edit(id, text) }
    return seal(id, text, files).map { .edit(id, text, sealed: $0) }
  }

  private func seal(_ id: UUID, _ text: String, _ files: [ChatFile]) -> String? {
    var left = Self.mostWords
    let named = files.map { file in
      left -= file.words?.start.utf16.count ?? 0
      return left < 0 ? ChatFile(id: file.id, name: file.name, size: file.size, picture: file.picture) : file
    }
    let encoder = JSONEncoder()
    encoder.outputFormatting = .withoutEscapingSlashes
    guard let key = keys.first, let note = try? encoder.encode(Note(text: text, files: named)) else { return nil }
    return try? Memo.seal(note, as: .message, id: id, with: key).base64EncodedString()
  }

  /// How a file is sealed for the memo.
  func seal(for file: UUID) -> ChatSeal {
    ChatSeal(id: file, keys: keys)
  }

  /// How a file that's in the memo opens; nil for one of someone's chat.
  func seal(of file: UUID) -> ChatSeal? {
    files[file] == nil ? nil : seal(for: file)
  }
}

/// How one file is sealed and opened, with its small picture.
struct ChatSeal: Sendable {
  fileprivate let id: UUID
  fileprivate let keys: [Data]

  struct Unopened: LocalizedError {
    let errorDescription: String? = String(localized: "This file can’t be opened here.")
  }

  func seal(_ plain: Data, as part: Memo.Part) throws -> Data {
    guard let key = keys.first else { throw Unopened() }
    return try Memo.seal(plain, as: part, id: id, with: key)
  }

  func open(_ sealed: Data, as part: Memo.Part) throws -> Data {
    guard let plain = Memo.open(sealed, as: part, id: id, with: keys) else { throw Unopened() }
    return plain
  }
}

extension ChatFile {
  /// As the server knows one of the memo.
  var sealed: ChatFile {
    ChatFile(id: id, name: "sealed", size: size + Memo.sealBytes)
  }
}

extension ChatConversation {
  /// What's pinned, but for a note that's still locked here: it has nothing to say yet.
  var openPins: [ChatPins.Pin] {
    pins.filter { $0.message.sealed == nil }
  }

  /// What a log shows: deleted notes leave nothing behind in your memo, since nobody else was told of them, and locked ones wait apart.
  func told(_ messages: [ChatMessage]) -> [ChatMessage] {
    isMemo ? messages.filter { !$0.deleted && $0.sealed == nil } : messages
  }
}

extension ChatState {
  /// What you keep for yourself: a conversation with nobody else in it.
  var memo: ChatConversation? {
    people?.memo.flatMap { conversations[$0.conversation] }
  }

  /// Your memo's newest note that's open here, or the one going there now, on one line, and when it was added.
  func preview(ofMemo memo: ChatConversation) -> (words: String, at: Date?) {
    if let going = going(to: [memo]) {
      return (going.files.isEmpty ? ChatText.words(going.text) : ChatText.inShort(going.files), going.sentAt)
    }
    guard let last = memo.told(memo.messages).last else {
      return (memo.messages.contains { $0.sealed != nil } ? String(localized: "Your notes are still locked here") : String(localized: "Notes, pictures and files, only for you"), nil)
    }
    return (last.files.map(ChatText.inShort) ?? last.words, Date(milliseconds: last.sentAt))
  }

  /// The pictures or the other files of a chat, as far as they're listed here. Your memo's come from its notes, the newest first: the server
  /// that lists a chat's can't tell what's in it.
  func files(_ which: ChatFileList.Which, in place: UUID) -> ChatFileList? {
    guard let memo, memo.id == place else { return files[.init(which: which, place: place)] }
    let files = memo.told(memo.messages).flatMap { note in
      (note.files ?? []).filter { ($0.picture != nil) == (which == .pictures) }
        .map { ChatSharedFile(file: $0, conversation: memo.id, message: note.id, number: note.number, from: note.from, sentAt: note.sentAt) }
    }
    return ChatFileList(which: which, place: place, page: 0, files: files.reversed(), count: files.count)
  }

  /// The notes with each of these words in them or in their files' names, the newest first.
  func notes(_ query: String) -> [ChatHit] {
    guard let memo else { return [] }
    return memo.told(memo.messages).reversed().filter { ChatFind.hasAll(query, ([$0.text] + ($0.files ?? []).map(\.name)).joined(separator: "\n")) }.map { ChatHit(conversation: memo.id, message: $0) }
  }
}
