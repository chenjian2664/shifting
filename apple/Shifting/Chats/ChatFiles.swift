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
import ShiftingRemote
import ShiftingSync

/// Files to and from the Remote server: over HTTPS, beside chat's connection, and in pieces, so messages go on meanwhile and a lost
/// line costs one piece. The Mac's `chatFiles.ts` does the same by the same rules.
actor ChatFiles {
  /// The server's address for files, and a session held to its key.
  typealias Way = (address: URL, session: URLSession)

  struct Refused: LocalizedError, Equatable {
    let status: Int
    /// Only too much is on its way for this person right now.
    var soon = false

    var errorDescription: String? {
      status == 404 ? String(localized: "This file isn’t on the server any more.") : String(localized: "The server can’t do this now.")
    }

    /// Where its person can do something about it.
    var why: ChatRefusal? {
      switch status {
      case 413: .room
      case 507: .disk
      case 429: soon ? nil : .day
      default: nil
      }
    }
  }

  private static let piece = 256 * 1024
  /// What a slow line still gets across in the time a server gives one request.
  private static let least = 16000
  private static let tries = 6
  /// The server does 12 things at once for a person, on all their devices together.
  private static let atOnce = WebSocketTaskSocket.requestsAtOnce

  private let way: @MainActor @Sendable () -> Way?
  /// Asks the server for a pass, which comes back as a frame; false when it can't now.
  private let askPass: @MainActor @Sendable () -> Bool
  /// How a file that's in the person's memo opens; nil for one of someone's chat.
  private let sealing: @MainActor @Sendable (UUID) -> ChatSeal?
  private var opening: Task<(way: Way, token: String), any Error>?
  private var pass: CheckedContinuation<String, any Error>?
  /// Those of connections that ended. A request on a closed one would bring the app down, so they close once none is running.
  private var old: [URLSession] = []
  private var running = 0
  private var waiting: [CheckedContinuation<Void, Never>] = []
  /// A retry can outlive the server or account that asked for it.
  private var owner = UUID()
  /// The small pictures shown last, so a chat opened again shows them at once.
  private let small = NSCache<NSUUID, NSData>()
  /// Files that came, each under its own name for the apps they're handed to. Those opened first go once they take more than their room.
  private let opened: URL
  private let room: Int
  private var here: [(id: UUID, size: Int)] = []
  /// Files to send and their small pictures, which iOS doesn't clear away and which outlast this run of the app.
  private let going: URL
  /// Files here can predate this login. Only the outbox restored for this account may show their previews.
  private var pending: Set<UUID> = []
  /// Between two tries of the same, doubled each time.
  private let pause: Duration

  init(opened: URL = .temporaryDirectory.appending(path: "ChatFiles", directoryHint: .isDirectory), room: Int = 400 * 1024 * 1024, going: URL, pause: Duration = .milliseconds(250),
       way: @escaping @MainActor @Sendable () -> Way?, askPass: @escaping @MainActor @Sendable () -> Bool, sealing: @escaping @MainActor @Sendable (UUID) -> ChatSeal?)
  {
    self.opened = opened
    self.room = room
    self.going = going
    self.pause = pause
    self.way = way
    self.askPass = askPass
    self.sealing = sealing
    small.totalCostLimit = 32 * 1024 * 1024
    try? FileManager.default.removeItem(at: opened)
  }

  func passed(_ token: String) {
    pass?.resume(returning: token)
    pass = nil
  }

  /// A new connection may be to another server, which mustn't see this one's pass.
  func startOver() {
    pass?.resume(throwing: URLError(.networkConnectionLost))
    pass = nil
    opening?.cancel()
    leaveOpened()
  }

  private func leaveOpened() {
    if let opening {
      Task {
        if let session = try? await opening.value.way.session {
          old.append(session)
          closeOld()
        }
      }
    }
    opening = nil
  }

  private func closeOld() {
    if running == 0 {
      old.forEach { $0.finishTasksAndInvalidate() }
      old = []
    }
  }

  /// Someone else may turn chat on next.
  func forget(keepingUnsent: Bool = false) {
    owner = UUID()
    startOver()
    small.removeAllObjects()
    pending = []
    here = []
    try? FileManager.default.removeItem(at: opened)
    if !keepingUnsent {
      try? FileManager.default.removeItem(at: going)
    }
  }

  /// What waits in this folder does so as it was written, a note too, so no backup takes it.
  nonisolated static func make(_ folder: URL) throws {
    var folder = folder
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    var excluded = URLResourceValues()
    excluded.isExcludedFromBackup = true
    try folder.setResourceValues(excluded)
  }

  /// Keeps what goes to the server until its message is there. What goes to the memo is sealed here, once: a file that goes on from an
  /// earlier try has to be the same.
  func give(_ file: ChatFile, _ bytes: Data, small picture: Data?, seal: ChatSeal? = nil) throws {
    try Self.make(going)
    try FileManager.default.createDirectory(at: folder(of: file.id), withIntermediateDirectories: true)
    try bytes.write(to: kept(file.id, Self.whole), options: .atomic)
    try picture?.write(to: kept(file.id, Self.little), options: .atomic)
    if let seal {
      try seal.seal(bytes, as: .file).write(to: kept(file.id, Self.whole, sealed: true), options: .atomic)
      try picture.map { try seal.seal($0, as: .small).write(to: kept(file.id, Self.little, sealed: true), options: .atomic) }
    }
    pending.insert(file.id)
  }

  /// The server has these now, or with `gone` nobody wants them any more.
  func release(_ files: [ChatFile], gone: Bool = false) {
    for file in files {
      if !gone, pending.contains(file.id) {
        // To show here without asking for them again.
        given(file.id).map { keep(file.id, $0) }
        let place = place(of: file)
        try? FileManager.default.createDirectory(at: place.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? FileManager.default.moveItem(at: kept(file.id, Self.whole), to: place)
        hold(file)
      }
      pending.remove(file.id)
      try? FileManager.default.removeItem(at: folder(of: file.id))
    }
  }

  /// What was to go when the app last closed and won't any more.
  func drop(but wanted: Set<UUID>) {
    pending = wanted
    for held in (try? FileManager.default.contentsOfDirectory(at: going, includingPropertiesForKeys: nil)) ?? [] where UUID(uuidString: held.lastPathComponent).map(wanted.contains) == false {
      try? FileManager.default.removeItem(at: held)
    }
  }

  private static let whole = "whole"
  private static let little = "small"

  private func folder(of id: UUID) -> URL {
    going.appending(path: id.uuidString)
  }

  private func kept(_ id: UUID, _ name: String, sealed: Bool = false) -> URL {
    folder(of: id).appending(path: sealed ? name + ".sealed" : name)
  }

  private func given(_ id: UUID) -> Data? {
    guard pending.contains(id) else { return nil }
    return try? Data(contentsOf: kept(id, Self.little))
  }

  /// Makes room for a file on the server, and says how much of it is there from an earlier try. One for the memo goes `sealed`.
  func start(_ file: ChatFile, sealed: Bool) async throws -> Int {
    try await tries { try await self.put(sealed ? file.sealed : file, at: 0, Data()) }
  }

  /// Sends a file from where the server has it to, as `start` said, and its small picture; `there` hears how much has got there.
  func send(_ file: ChatFile, sealed: Bool, from: Int, there: @MainActor @Sendable (Int) -> Void) async throws {
    guard pending.contains(file.id) else { throw CancellationError() }
    let owner = owner
    let bytes = try Data(contentsOf: kept(file.id, Self.whole, sealed: sealed), options: .alwaysMapped)
    let goes = sealed ? file.sealed : file
    var piece = Self.piece
    var at = from
    var still = 0
    while at < goes.size {
      await there(min(at, file.size))
      try check(owner)
      let next = try await tries {
        try await self.put(goes, at: at, bytes[at ..< min(at + piece, bytes.count)])
      } again: { error in
        // A slow line needs more time for a piece than it gets, and a proxy set up before files took smaller ones.
        let smaller = piece > Self.least
        piece = max(Self.least, piece / 4)
        return Self.mayPass(error) || smaller && (error as? Refused)?.why == .room
      }
      still = next > at ? 0 : still + 1
      guard still < Self.tries else { throw Refused(status: 0) }
      at = next
    }
    if given(file.id) != nil {
      let picture = try Data(contentsOf: kept(file.id, Self.little, sealed: sealed))
      _ = try await tries { try await self.request("\(file.id.uuidString)/small", put: picture) }
    }
    await there(file.size)
  }

  func smallPicture(_ id: UUID) async throws -> Data {
    if let held = small.object(forKey: id as NSUUID) as Data? ?? given(id) {
      return held
    }
    let owner = owner
    let seal = await sealing(id)
    try check(owner)
    let came = try await tries { try await self.request("\(id.uuidString)/small") }
    let picture = try seal?.open(came, as: .small) ?? came
    keep(id, picture)
    return picture
  }

  /// A whole file, on this iPhone from now on; `there` hears how much has come.
  func open(_ file: ChatFile, there: @MainActor @Sendable (Int) -> Void = { _ in }) async throws -> URL {
    let owner = owner
    let place = place(of: file)
    if FileManager.default.fileExists(atPath: place.path) {
      hold(file)
      return place
    }
    let part = opened.appending(path: UUID().uuidString)
    try FileManager.default.createDirectory(at: place.deletingLastPathComponent(), withIntermediateDirectories: true)
    try Data().write(to: part)
    defer { try? FileManager.default.removeItem(at: part) }
    let handle = try FileHandle(forWritingTo: part)
    defer { try? handle.close() }
    let seal = await sealing(file.id)
    let size = seal == nil ? file.size : file.sealed.size
    var at = 0
    while at < size {
      await there(min(at, file.size))
      try check(owner)
      let bytes = try await tries { [at] in try await self.request("\(file.id.uuidString)?at=\(at)") }.prefix(size - at)
      guard !bytes.isEmpty else { throw Refused(status: 0) }
      try handle.write(contentsOf: bytes)
      at += bytes.count
    }
    // One that's sealed opens only whole.
    try seal?.open(Data(contentsOf: part), as: .file).write(to: part)
    if !FileManager.default.fileExists(atPath: place.path) {
      try FileManager.default.moveItem(at: part, to: place)
    }
    hold(file)
    return place
  }

  /// This one is the last to go now.
  private func hold(_ file: ChatFile) {
    here.removeAll { $0.id == file.id }
    here.append((file.id, file.size))
    while here.count > 1, here.reduce(0, { $0 + $1.size }) > room {
      try? FileManager.default.removeItem(at: opened.appending(path: here.removeFirst().id.uuidString))
    }
  }

  /// The name comes from someone else, and mustn't lead anywhere but into this file's own folder.
  private func place(of file: ChatFile) -> URL {
    let name = file.name.replacing("/", with: "_")
    return opened.appending(path: file.id.uuidString).appending(path: [".", ".."].contains(name) ? "file" : name)
  }

  private func keep(_ id: UUID, _ picture: Data) {
    small.setObject(picture as NSData, forKey: id as NSUUID, cost: picture.count)
  }

  /// How much of the file is there now.
  private func put(_ file: ChatFile, at: Int, _ body: Data) async throws -> Int {
    let reply = try await request("\(file.id.uuidString)?size=\(file.size)&at=\(at)", put: body)
    guard let there = Int(String(decoding: reply, as: UTF8.self)), (0 ... file.size).contains(there) else { throw URLError(.cannotParseResponse) }
    return there
  }

  /// Anything but the server's clear no may go through next time.
  private static func mayPass(_ error: any Error) -> Bool {
    guard let refused = error as? Refused else { return true }
    return refused.soon || refused.status >= 500 && refused.status != 507
  }

  private func check(_ original: UUID) throws {
    try Task.checkCancellation()
    guard original == owner else { throw CancellationError() }
  }

  /// Tries again after a wait, while `again` says it's worth it.
  private func tries<T: Sendable>(_ work: () async throws -> T, again: (any Error) -> Bool = mayPass) async throws -> T {
    let owner = owner
    var failed = 0
    while true {
      try check(owner)
      do {
        let result = try await work()
        try check(owner)
        return result
      } catch {
        failed += 1
        try check(owner)
        guard failed < Self.tries, again(error) else { throw error }
        try await Task.sleep(for: pause * (1 << failed))
      }
    }
  }

  private func request(_ path: String, put body: Data? = nil) async throws -> Data {
    let owner = owner
    if running == Self.atOnce {
      await withCheckedContinuation { waiting.append($0) }
    } else {
      running += 1
    }
    defer {
      if waiting.isEmpty {
        running -= 1
        closeOld()
      } else {
        waiting.removeFirst().resume()
      }
    }
    var again = false
    while true {
      try check(owner)
      let (way, token) = try await opened()
      try check(owner)
      guard let url = URL(string: path, relativeTo: way.address) else { throw URLError(.badURL) }
      var request = URLRequest(url: url, timeoutInterval: 30)
      request.httpMethod = body == nil ? "GET" : "PUT"
      request.httpBody = body
      request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
      let (reply, response) = try await way.session.data(for: request)
      let said = response as? HTTPURLResponse
      let status = said?.statusCode ?? 0
      if status == 200 {
        return reply
      }
      guard status == 401, !again else { throw Refused(status: status, soon: status == 429 && said?.value(forHTTPHeaderField: "Retry-After") != nil) }
      // A pass lasts an hour, or until the server starts again.
      if try await opening?.value.token == token {
        leaveOpened()
      }
      again = true
    }
  }

  private func opened() async throws -> (way: Way, token: String) {
    let task = opening ?? Task {
      let late = Task {
        try await Task.sleep(for: .seconds(10))
        pass?.resume(throwing: URLError(.timedOut))
        pass = nil
      }
      defer { late.cancel() }
      let token = try await withCheckedThrowingContinuation { continuation in
        // An earlier one may have been called off before it asked, and must not wait for good.
        pass?.resume(throwing: URLError(.networkConnectionLost))
        pass = continuation
        Task {
          if await !askPass() {
            startOver()
          }
        }
      }
      guard let way = await way() else { throw URLError(.notConnectedToInternet) }
      // Its pass was another connection's.
      guard !Task.isCancelled else {
        way.session.invalidateAndCancel()
        throw URLError(.networkConnectionLost)
      }
      return (way, token)
    }
    opening = task
    do {
      return try await task.value
    } catch {
      if opening == task {
        opening = nil
      }
      throw error
    }
  }
}
