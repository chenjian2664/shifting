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
import ImageIO
import os
@testable import Shifting
import ShiftingSync
import Testing
import UIKit
import UniformTypeIdentifiers
import zlib

/// The server's part for files: it keeps what comes in its place, and answers each piece with how much of the file is there.
final class FileServer: @unchecked Sendable {
  struct Held {
    let size: Int
    var bytes = Data()
    var small: Data?
  }

  private static let all = OSAllocatedUnfairLock<[String: FileServer]>(initialState: [:])

  private let lock = NSLock()
  private var files: [String: Held] = [:]
  private var said: [String] = []
  private var pass = "pass-1"
  private var most = Int.max
  /// What goes wrong with a request, by the size of what it brings: a status, below zero for one that says to ask again soon, or 0 for a
  /// line that drops.
  private var trouble: (@Sendable (Int?) -> Int?)?
  private let host = "\(UUID().uuidString.lowercased()).example.com"

  init() {
    Self.all.withLock { $0[host] = self }
  }

  /// A new one for each connection, as the app makes them.
  var way: ChatFiles.Way? {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.protocolClasses = [Answers.self]
    return URL(string: "https://\(host)/v1/files/").map { ($0, URLSession(configuration: configuration)) }
  }

  subscript(_ id: UUID) -> Held? {
    get { lock.withLock { files[id.uuidString] } }
    set { lock.withLock { files[id.uuidString] = newValue } }
  }

  /// Each request without the start of its ID, with the size of what it brought.
  var asked: [String] {
    lock.withLock { said }
  }

  func change(pass: String? = nil, most: Int? = nil, trouble: (@Sendable (Int?) -> Int?)? = nil) {
    lock.withLock {
      self.pass = pass ?? self.pass
      self.most = most ?? self.most
      self.trouble = trouble
    }
  }

  fileprivate func answer(_ request: URLRequest, _ body: Data?) -> (status: Int, bytes: Data) {
    lock.withLock {
      guard let url = request.url, let parts = URLComponents(url: url, resolvingAgainstBaseURL: true) else { return (400, Data()) }
      let path = parts.path.split(separator: "/").dropFirst(2).map(String.init)
      let query = Dictionary((parts.queryItems ?? []).map { ($0.name, Int($0.value ?? "") ?? 0) }) { $1 }
      said.append(([request.httpMethod ?? "", "\(path.joined(separator: "/").dropFirst(24))\(parts.query.map { "?\($0)" } ?? "")"] + (body.map { ["\($0.count)"] } ?? [])).joined(separator: " "))
      if let status = trouble?(body?.count) {
        return (status, Data())
      }
      guard request.value(forHTTPHeaderField: "Authorization") == "Bearer \(pass)" else { return (401, Data()) }
      let id = path[0]
      let isSmall = path.count > 1
      guard let body else {
        guard let held = files[id] else { return (404, Data()) }
        return (200, isSmall ? held.small ?? Data() : held.bytes.dropFirst(query["at"] ?? 0).prefix(512 * 1024))
      }
      if isSmall {
        files[id]?.small = body
        return (200, Data())
      }
      guard let size = query["size"], files[id] != nil || size <= most else { return (413, Data()) }
      if files[id]?.bytes.count ?? 0 == query["at"] {
        files[id, default: Held(size: size)].bytes += body
      }
      return (200, Data("\(files[id]?.bytes.count ?? 0)".utf8))
    }
  }

  private final class Answers: URLProtocol {
    override class func canInit(with _: URLRequest) -> Bool {
      true
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest {
      request
    }

    override func startLoading() {
      let body = request.httpMethod == "PUT" ? request.httpBody ?? request.httpBodyStream.map(Self.read) ?? Data() : nil
      guard let url = request.url, let server = FileServer.all.withLock({ $0[url.host() ?? ""] }) else { return }
      let (status, bytes) = server.answer(request, body)
      guard status != 0, let response = HTTPURLResponse(url: url, statusCode: abs(status), httpVersion: nil, headerFields: status < 0 ? ["Retry-After": "1"] : nil) else {
        client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost))
        return
      }
      client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
      client?.urlProtocol(self, didLoad: bytes)
      client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}

    private static func read(_ stream: InputStream) -> Data {
      stream.open()
      defer { stream.close() }
      var all = Data()
      var some = [UInt8](repeating: 0, count: 64 * 1024)
      while case let count = stream.read(&some, maxLength: some.count), count > 0 {
        all += some[..<count]
      }
      return all
    }
  }
}

private func bytes(_ size: Int) -> Data {
  Data((0 ..< size).map { UInt8($0 % 251) })
}

@MainActor
struct ChatFilesTests {
  private let server = FileServer()
  private let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)

  /// As the app has them, with the pass the server gives over chat's connection.
  private func files(room: Int = .max, seal: ChatSeal? = nil, pass: @escaping @MainActor @Sendable () -> String = { "pass-1" }) -> ChatFiles {
    final class Given {
      weak var files: ChatFiles?
    }
    let given = Given()
    let files = ChatFiles(opened: folder.appending(path: "opened"), room: room, going: folder.appending(path: "going"), pause: .milliseconds(1), way: { [server] in server.way }, askPass: { [given] in
      let files = given.files
      Task { await files?.passed(pass()) }
      return true
    }, sealing: { _ in seal })
    given.files = files
    return files
  }

  private func file(_ size: Int, name: String = "chart.png") -> ChatFile {
    ChatFile(id: UUID(), name: name, size: size)
  }

  private func status(_ work: () async throws -> some Any) async -> Int? {
    do {
      _ = try await work()
      return nil
    } catch {
      return (error as? ChatFiles.Refused)?.status ?? 0
    }
  }

  @Test func anotherAccountGetsNeitherTheFileNorItsSmallPictureFromHere() async throws {
    let files = files()
    let picture = file(1)
    server[picture.id] = .init(size: 1, bytes: Data([1]), small: Data([2]))
    let opened = try await files.open(picture)
    #expect(try Data(contentsOf: opened) == Data([1]))
    #expect(try await files.smallPicture(picture.id) == Data([2]))
    let draft = file(1)
    try await files.give(draft, Data([5]), small: Data([6]))
    #expect(try await files.smallPicture(draft.id) == Data([6]))
    await files.forget(keepingUnsent: true)
    #expect(!FileManager.default.fileExists(atPath: opened.path))
    server[picture.id] = .init(size: 1, bytes: Data([3]), small: Data([4]))
    #expect(try await Data(contentsOf: files.open(picture)) == Data([3]))
    #expect(try await files.smallPicture(picture.id) == Data([4]))
    #expect(await status { try await files.smallPicture(draft.id) } == 404)
    await #expect(throws: CancellationError.self) { try await files.send(draft, sealed: false, from: 0) { _ in } }
    #expect(server[draft.id] == nil)
  }

  @Test func aTransferWaitingForAPassStopsWhenTheAccountChanges() async throws {
    var asked = 0
    let files = ChatFiles(opened: folder.appending(path: "opened"), going: folder.appending(path: "going"), pause: .milliseconds(1), way: { [server] in server.way }, askPass: {
      asked += 1
      return asked == 1
    }, sealing: { _ in nil })
    let picture = file(1)
    let transfer = Task { try await files.smallPicture(picture.id) }
    try await eventually { asked == 1 }
    await files.forget(keepingUnsent: true)
    await #expect(throws: CancellationError.self) { try await transfer.value }
    #expect(asked == 1 && server.asked.isEmpty)
  }

  @Test func sendsAFileInPiecesWithItsSmallPictureLastAndGoesOnFromAnEarlierTry() async throws {
    let files = files()
    let sent = file(600_000)
    try await files.give(sent, bytes(sent.size), small: bytes(20))
    var there: [Int] = []
    try await files.send(sent, sealed: false, from: files.start(sent, sealed: false)) { there.append($0) }
    #expect(server[sent.id]?.bytes == bytes(sent.size) && server[sent.id]?.small == bytes(20))
    #expect(there == [0, 262_144, 524_288, 600_000])
    let end = sent.id.uuidString.dropFirst(24)
    #expect(server.asked == ["PUT \(end)?size=600000&at=0 0", "PUT \(end)?size=600000&at=0 262144", "PUT \(end)?size=600000&at=262144 262144", "PUT \(end)?size=600000&at=524288 75712", "PUT \(end)/small 20"])
    server[sent.id]?.bytes.removeLast(300_000)
    #expect(try await files.start(sent, sealed: false) == 300_000)
    // There since, so it's shown without asking for it.
    await files.release([sent])
    #expect(try await files.smallPicture(sent.id) == bytes(20))
    #expect(try await Data(contentsOf: files.open(sent)) == bytes(sent.size))
    #expect(server.asked.count == 6)
  }

  /// Sealed once, so it goes on from an earlier try as the same file. A device with its key opens it, and nothing else does.
  @Test func sealsAFileOfTheMemoOnceAndOpensItOnlyWithItsKey() async throws {
    let sent = file(600_000)
    func seal(_ key: Data) -> ChatSeal {
      var memo = ChatMemo()
      _ = memo.take([key], nil)
      return memo.seal(for: sent.id)
    }
    let key = Memo.newKey()
    let files = files()
    try await files.give(sent, bytes(sent.size), small: bytes(300), seal: seal(key))
    var there: [Int] = []
    try await files.send(sent, sealed: true, from: files.start(sent, sealed: true)) { there.append($0) }
    let kept = try #require(server[sent.id])
    #expect(there == [0, 262_144, 524_288, 600_000] && kept.size == sent.size + Memo.sealBytes && kept.bytes.count == kept.size)
    #expect([kept.bytes, kept.small ?? Data()].allSatisfy { $0.range(of: bytes(16)) == nil })
    server[sent.id]?.bytes.removeLast(300_000)
    try await files.send(sent, sealed: true, from: files.start(sent, sealed: true)) { _ in }
    #expect(server[sent.id]?.bytes == kept.bytes)

    await files.release([sent], gone: true)
    let other = self.files(seal: seal(key))
    #expect(try await Data(contentsOf: other.open(sent)) == bytes(sent.size))
    #expect(try await other.smallPicture(sent.id) == bytes(300))
    let without = self.files(seal: seal(Memo.newKey()))
    await #expect(throws: ChatSeal.Unopened.self) { try await without.open(sent) }
    await #expect(throws: ChatSeal.Unopened.self) { try await without.smallPicture(sent.id) }
    #expect(try FileManager.default.subpathsOfDirectory(atPath: folder.appending(path: "opened").path).allSatisfy { !$0.contains(".") }, "What didn't open isn't kept")
  }

  @Test func takesSmallerPiecesWhereAWholeOneDoesNotGetAcrossAndSaysWhyTheServerTakesNone() async throws {
    let files = files()
    let sent = file(200_000)
    try await files.give(sent, bytes(sent.size), small: nil)
    // A slow line, then a proxy that lets only small requests through.
    server.change { $0.flatMap { $0 > 70000 ? 0 : $0 > 16000 ? 413 : nil } }
    try await files.send(sent, sealed: false, from: 0) { _ in }
    #expect(server[sent.id]?.bytes == bytes(sent.size))
    #expect(server.asked.prefix(4).map { $0.split(separator: " ").last } == ["200000", "65536", "16384", "16000"])

    server.change(most: 1000)
    let before = server.asked.count
    #expect(await status { try await files.start(file(2000), sealed: false) } == 413)
    #expect(server.asked.count == before + 1, "Asking again changes nothing")
    for (said, why) in [(507, ChatRefusal.disk), (429, .day), (413, .room)] {
      server.change { _ in said }
      let before = server.asked.count
      #expect(await status { try await files.start(file(2000), sealed: false) } == said && ChatFiles.Refused(status: said).why == why)
      #expect(server.asked.count == before + 1, "\(said)")
    }
    // One that's only busy with this person's other files takes it soon.
    server.change { _ in -429 }
    let busy = server.asked.count
    #expect(await status { try await files.start(file(2000), sealed: false) } == 429 && server.asked.count == busy + 6 && ChatFiles.Refused(status: 429, soon: true).why == nil)
    server.change { _ in 0 }
    #expect(await status { try await files.start(file(2000), sealed: false) } == 0)
  }

  @Test func asksForANewPassWhenTheServerWantsOneAndNeverShowsOneServerAnothers() async throws {
    var pass = "pass-1"
    let files = files { pass }
    let held = file(5000)
    _ = try await files.start(held, sealed: false)
    server.change(pass: "pass-2")
    pass = "pass-2"
    // Several at once with the old one ask for a single new one.
    try await withThrowingTaskGroup(of: Int.self) { group in
      (0 ..< 20).forEach { _ in group.addTask { try await files.start(held, sealed: false) } }
      try await group.waitForAll()
    }
    #expect(server.asked.count <= 1 + 20 + 6)
    server.change(pass: "pass-3")
    pass = "pass-3"
    await files.startOver()
    let before = server.asked.count
    _ = try await files.start(held, sealed: false)
    #expect(server.asked.count == before + 1)
  }

  @Test(.timeLimit(.minutes(1))) func goesOnWhenTheConnectionStartsOverWhileAPassIsAskedFor() async throws {
    let files = files()
    let held = file(5000)
    for _ in 0 ..< 200 {
      try await withThrowingTaskGroup(of: Void.self) { group in
        for turn in 0 ..< 8 {
          group.addTask {
            if turn == 2 {
              await files.startOver()
            } else {
              _ = try await files.start(held, sealed: false)
            }
          }
        }
        try await group.waitForAll()
      }
      await files.startOver()
    }
  }

  @Test func keepsAFileUnderItsNameButNeverWhereTheNameLeads() async throws {
    let files = files()
    for (name, kept) in [("ci-retry.log", "ci-retry.log"), ("../../run.sh", ".._.._run.sh"), ("..", "file")] {
      let held = file(700_000, name: name)
      server[held.id] = FileServer.Held(size: held.size, bytes: bytes(held.size))
      let place = try await files.open(held)
      #expect(place.lastPathComponent == kept && place.deletingLastPathComponent().lastPathComponent == held.id.uuidString)
      #expect(try Data(contentsOf: place) == bytes(held.size))
    }
    #expect(await status { try await files.open(file(5)) } == 404)
    // What was given and isn't wanted any more goes; the rest stays for the next time the app opens.
    let (stays, goes) = (file(3), file(3))
    for each in [stays, goes] {
      try await files.give(each, bytes(3), small: nil)
    }
    await files.drop(but: [stays.id])
    #expect(try FileManager.default.contentsOfDirectory(atPath: folder.appending(path: "going").path) == [stays.id.uuidString])
  }

  @Test func dropsTheFilesOpenedLongestAgoOnceTheyTakeTooMuchRoom() async throws {
    let files = files(room: 1500)
    let (one, two, three, mine) = (file(700), file(700), file(700), file(700))
    for each in [one, two, three] {
      server[each.id] = FileServer.Held(size: each.size, bytes: bytes(each.size))
    }
    let first = try await files.open(one)
    _ = try await files.open(two)
    _ = try await files.open(one)
    _ = try await files.open(three)
    let opened = { try Set(FileManager.default.contentsOfDirectory(atPath: folder.appending(path: "opened").path)) }
    #expect(try opened() == [one.id.uuidString, three.id.uuidString] && Data(contentsOf: first) == bytes(700))
    // Those it sent stay to be shown too.
    try await files.give(mine, bytes(700), small: nil)
    await files.release([mine])
    #expect(try opened() == [three.id.uuidString, mine.id.uuidString])
  }
}

struct ChatFileNotesTests {
  private func text(_ words: String) -> Data {
    words.data(using: .isoLatin1) ?? Data()
  }

  private func has(_ all: Data?, _ words: String) -> Bool {
    all?.range(of: text(words)) != nil
  }

  private func big(_ value: Int, _ count: Int = 4) -> Data {
    Data((0 ..< count).reversed().map { UInt8(value >> (8 * $0) & 0xFF) })
  }

  private func little(_ value: Int, _ count: Int = 4) -> Data {
    Data(big(value, count).reversed())
  }

  private func segment(_ marker: UInt8, _ body: Data) -> Data {
    Data([0xFF, marker]) + big(body.count + 2, 2) + body
  }

  /// A camera's note that says how it was held, and where, in either order of bytes.
  private func exif(_ turned: Int, little isLittle: Bool) -> Data {
    let number = isLittle ? little : big
    let entries = number(0x8825, 2) + number(4, 2) + number(1, 4) + number(99, 4) + number(0x0112, 2) + number(3, 2) + number(1, 4) + number(turned, 2) + Data([0, 0])
    return segment(0xE1, text("Exif\0\0" + (isLittle ? "II" : "MM")) + number(42, 2) + number(8, 4) + number(2, 2) + entries + number(0, 4) + text("GPS 37.3349"))
  }

  private func photo(_ notes: Data...) -> Data {
    let scan = Data([0xFF, 0xDA, 0, 4, 1, 2, 9, 8, 0xFF, 0, 7, 0xFF, 0xD3, 6])
    return Data([0xFF, 0xD8]) + segment(0xE0, text("JFIF\0")) + notes.joined() + segment(0xDB, text("table")) + scan + segment(0xC4, text("more")) + scan + Data([0xFF, 0xD9])
  }

  /// Cut off anywhere, or with any of its bytes wrong, a picture mustn't bring the app down.
  private func readsBroken(_ picture: Data, _ kind: ChatFileNotes.Kind) {
    for at in picture.indices {
      _ = ChatFileNotes.withoutNotes(Data(picture.prefix(at)), kind)
      for wrong: UInt8 in [0, 1, 0x7F, 0xFF] {
        var broken = picture
        broken[at] = wrong
        _ = ChatFileNotes.withoutNotes(broken, kind)
      }
    }
  }

  @Test func takesAPhotosNotesOutButHowItsTurnedAndItsColors() {
    let taken = photo(exif(6, little: true), segment(0xE1, text("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta GPSLatitude>")), segment(0xE2, text("ICC_PROFILE\0colors")), segment(0xE2, text("MPF\0second")),
                      segment(0xED, text("Photoshop 3.0")), segment(0xFE, text("by me")), segment(0xEE, text("Adobe")))
    // A phone's file goes on with a second picture that has notes of its own.
    let clean = ChatFileNotes.withoutNotes(taken + photo(exif(1, little: false)), .jpeg)
    for gone in ["GPS", "xmpmeta", "MPF", "Photoshop", "by me"] {
      #expect(!has(clean, gone), "\(gone)")
    }
    for stays in ["JFIF", "ICC_PROFILE\0colors", "Adobe", "table", "more"] {
      #expect(has(clean, stays), "\(stays)")
    }
    #expect(clean?.suffix(2) == Data([0xFF, 0xD9]))
    // Turned as it was: taking its notes out again changes nothing.
    #expect(clean.flatMap { ChatFileNotes.withoutNotes($0, .jpeg) } == clean)
    #expect(clean?.dropFirst(2).prefix(36) == segment(0xE1, text("Exif\0\0MM\0*") + big(8) + Data([0, 1, 0x01, 0x12, 0, 3]) + big(1) + Data([0, 6, 0, 0]) + big(0)))
    #expect(ChatFileNotes.withoutNotes(photo(exif(1, little: false)), .jpeg) == photo())
    // Cut off, or not what it says.
    for odd in [taken.dropLast(6), taken.prefix(40), Data([0xFF, 0xD8, 0xFF, 0xE1]), Data([0xFF, 0xD8]) + text("words")] {
      #expect(ChatFileNotes.withoutNotes(Data(odd), .jpeg) == nil)
    }
    readsBroken(taken, .jpeg)
  }

  @Test func takesTheNotesOutOfAPNGAndAWebP() {
    func chunk(_ name: String, _ body: String) -> Data {
      big(body.count) + text(name + body) + Data(count: 4)
    }
    func png(_ middle: Data...) -> Data {
      Data([0x89]) + text("PNG\r\n\u{1A}\n") + chunk("IHDR", "size") + middle.joined() + chunk("IDAT", "picture") + chunk("IEND", "")
    }
    #expect(ChatFileNotes.withoutNotes(png(chunk("eXIf", "GPS"), chunk("tEXt", "me"), chunk("iTXt", "xmp"), chunk("zTXt", "z"), chunk("caBX", "who made it"), chunk("iCCP", "colors")) + text("after it"), .png) == png(chunk("iCCP", "colors")))
    #expect(ChatFileNotes.withoutNotes(png().prefix(30), .png) == nil)
    readsBroken(png(chunk("eXIf", "MM\0*\0\0\0\u{8}\0\u{1}\u{1}\u{12}")), .png)

    func part(_ name: String, _ body: Data) -> Data {
      text(name) + little(body.count) + body + Data(count: body.count % 2)
    }
    func webp(_ parts: Data...) -> Data {
      text("RIFF") + little(4 + parts.reduce(0) { $0 + $1.count }) + text("WEBP") + parts.joined()
    }
    #expect(ChatFileNotes.withoutNotes(webp(part("VP8X", Data([0b11100, 0, 0])), part("VP8 ", text("picture")), part("EXIF", text("GPS")), part("XMP ", text("xm")), part("C2PA", text("me"))), .webp)
      == webp(part("VP8X", Data([0b10000, 0, 0])), part("VP8 ", text("picture"))))
    #expect(ChatFileNotes.withoutNotes(webp(part("VP8X", Data())), .webp) == nil)
    readsBroken(webp(part("VP8X", Data([0b11100, 0, 0])), part("EXIF", text("II*\0\u{8}\0\0\0\u{1}\0"))), .webp)
  }

  @Test func zeroesAVideosPlaceAndKnowsAVideoAndAnIPhonesPhoto() {
    let film = Data([0, 0, 0, 24]) + text("ftypqt  ") + Data([0, 200, 255]) + text("mdat 1+1/2 +37.3349-122.0090+010.000/\0+3734.5-12200.9/end")
    let clean = ChatFileNotes.videoWithoutPlace(film)
    #expect(clean.count == film.count && has(clean, "mdat 1+1/2 +00.0000-000.0000+000.000/\0+0000.0-00000.0/end"))
    #expect(ChatFileNotes.isVideo(Data([0x1A, 0x45, 0xDF, 0xA3]) + text("matroska")) && ChatFileNotes.isVideo(text("RIFF") + little(9) + text("AVI LIST")))
    let heic = Data([0, 0, 0, 24]) + text("ftypheic")
    #expect(ChatFileNotes.isVideo(film) && !ChatFileNotes.isHEIC(film) && !ChatFileNotes.isVideo(heic) && ChatFileNotes.isHEIC(heic) && !ChatFileNotes.isVideo(text("some words here")))
  }

  /// What these apps can't clean goes only when it names no place.
  @Test func knowsAPictureOrAVideoThatMayStillSayWhereItWasTaken() throws {
    let movie = Data([0, 0, 0, 24]) + text("ftypmp42")
    for (what, file) in try [
      "tiff": taken(40, 30, as: .tiff), "drawn gif": taken(40, 30, as: .gif), "II": Data(exif(1, little: true).dropFirst(10)), "MM": Data(exif(1, little: false).dropFirst(10)), "layered": text("8BPS\0") + exif(1, little: false).dropFirst(10),
      "named": text("8BPS<photoshop:City>"), "canon": Data([0, 0, 0, 24]) + text("ftypcrx CMT4II*\0"), "jxl": Data([0, 0, 0, 12]) + text("JXL \r\n\0\0\0\tbrobExif"),
      "gif": text("GIF89a\0XMP DataXMP<exif:GPSLatitude>"), "phone": movie + text("\0\0\0(loci\0\0\0\0where"), "action": movie + text("gpmd\0\0\0\0\0\0\0\u{1}"),
    ] {
      #expect(ChatFileNotes.maySayWhere(file), "\(what)")
      #expect(throws: ChatFileTrouble.saysWhere("it"), "\(what)") { try ChatFileNotes.prepare(UUID(), ChatPicked(name: "it", bytes: file)) }
    }
    // Anything else may talk of places, and a kind that's cleaned has none left.
    let tiff = try taken(40, 30, as: .tiff, nowhere: true)
    for (what, file) in ["tiff": tiff, "gif": text("GIF89a\0NETSCAPE2.0"), "movie": movie + text("moov"), "code": text(#"const at = photo[":GPSLatitude"]"#), "png": Data([0x89]) + text("PNG:GPSL")] {
      #expect(!ChatFileNotes.maySayWhere(file), "\(what)")
    }
    #expect(try ChatFileNotes.prepare(UUID(), ChatPicked(name: "scan.tiff", bytes: tiff)).bytes == tiff)
  }

  @Test func showsALogsFirstLinesAndNoneOfWhatIsNotWords() {
    func log(_ words: String) -> ChatFile.Words? {
      ChatFileNotes.words(Data(words.utf8))
    }
    #expect(log("\u{1B}[31mfailed\u{1B}[0m\r\n  at retry\r\n") == .init(start: "failed\n  at retry", lines: 2))
    #expect(log((1 ... 214).map { "try \($0)" }.joined(separator: "\n")) == .init(start: (1 ... 8).map { "try \($0)" }.joined(separator: "\n"), lines: 214))
    #expect(log(String(repeating: String(repeating: "👍", count: 150) + "\n", count: 20)).map { $0.start.utf16.count <= 1000 } == true)
    for none in ["", " \n\n", #"{"nodes":[\#(String(repeating: "1,", count: 3000))1]}"#] {
      #expect(log(none) == nil)
    }
    #expect(ChatFileNotes.words(text("words\0more")) == nil && ChatFileNotes.words(Data([0xFF, 0xFE, 65, 66])) == nil)
    #expect(ChatText.plain("a\u{07}b\tc\n[INFO] d") == "ab\tc\n[INFO] d")
    #expect(["Screenshot 10.08.png", "../../run.sh", "gnp.\u{202E}exe", "gpj.\u{200F}.\u{061C}exe", " \n"].map(ChatFileNotes.name) == ["Screenshot 10.08.png", "....run.sh", "gnp.exe", "gpj..exe", "file"])
  }

  /// A drawn picture as a camera would hand it over: turned on its side, with a place unless it's `nowhere`.
  private func taken(_ width: Int, _ height: Int, as type: UTType, turned: Int = 1, nowhere: Bool = false) throws -> Data {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let image = UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format).image { context in
      UIColor.systemTeal.setFill()
      context.fill(CGRect(x: 0, y: 0, width: width, height: height))
      UIColor.systemRed.setFill()
      context.fill(CGRect(x: 0, y: 0, width: width / 2, height: height / 2))
    }
    let made = NSMutableData()
    let to = try #require(CGImageDestinationCreateWithData(made, type.identifier as CFString, 1, nil))
    var facts: [CFString: Any] = [kCGImagePropertyOrientation: turned]
    facts[kCGImagePropertyGPSDictionary] = nowhere ? nil : [kCGImagePropertyGPSLatitude: 37.3349, kCGImagePropertyGPSLatitudeRef: "N", kCGImagePropertyGPSLongitude: 122.009, kCGImagePropertyGPSLongitudeRef: "W"]
    try CGImageDestinationAddImage(to, #require(image.cgImage), facts as CFDictionary)
    try #require(CGImageDestinationFinalize(to))
    return made as Data
  }

  private func facts(_ picture: Data) -> [CFString: Any] {
    CGImageSourceCreateWithData(picture as CFData, nil).flatMap { CGImageSourceCopyPropertiesAtIndex($0, 0, nil) as? [CFString: Any] } ?? [:]
  }

  @Test func readsAPictureUprightAndSendsItWithoutItsPlace() throws {
    for (type, name) in [(UTType.jpeg, "IMG_1.JPG"), (.png, "IMG_1.PNG"), (.heic, "IMG_1.jpg")] {
      let photo = try taken(1200, 800, as: type, turned: 6)
      #expect(facts(photo)[kCGImagePropertyGPSDictionary] != nil)
      let (file, whole, small) = try ChatFileNotes.prepare(UUID(), ChatPicked(name: "IMG_1.\(type.preferredFilenameExtension?.uppercased() == "JPEG" ? "JPG" : type.preferredFilenameExtension?.uppercased() ?? "")", bytes: photo))
      #expect(file.name == name && file.size == whole.count && file.picture == .init(width: 800, height: 1200), "\(name): \(file)")
      // A PNG can't say how it's turned without its notes, so it's drawn anew.
      let seen = facts(whole)
      #expect(seen[kCGImagePropertyGPSDictionary] == nil && seen[kCGImagePropertyOrientation] as? Int ?? 1 == (type == .png ? 1 : 6) && seen[kCGImagePropertyPixelWidth] as? Int == (type == .png ? 800 : 1200), "\(name)")
      let shown = try #require(small.flatMap { UIImage(data: $0)?.cgImage })
      #expect(shown.width == 400 && shown.height == 600 && small.map(facts)?[kCGImagePropertyGPSDictionary] == nil, "\(name): \(shown.width) × \(shown.height)")
    }
  }

  @Test func showsTheTopOfALongPictureAndLeavesASmallOneAsItIs() throws {
    let long = try #require(ChatFileNotes.prepare(UUID(), ChatPicked(name: "long.png", bytes: taken(600, 3000, as: .png))).small.flatMap { UIImage(data: $0)?.cgImage })
    #expect(long.width == 440 && long.height == 520)
    let icon = try #require(ChatFileNotes.prepare(UUID(), ChatPicked(name: "icon.png", bytes: taken(20, 10, as: .png))).small.flatMap { UIImage(data: $0)?.cgImage })
    #expect(icon.width == 20 && icon.height == 10)
  }

  @Test func keepsAPictureMovingAndPlaysItFrameByFrame() async throws {
    let made = NSMutableData()
    let to = try #require(CGImageDestinationCreateWithData(made, UTType.gif.identifier as CFString, 2, nil))
    CGImageDestinationSetProperties(to, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary)
    for width in [30, 20] {
      let frame = UIGraphicsImageRenderer(size: CGSize(width: 40, height: 40)).image { $0.fill(CGRect(x: 0, y: 0, width: width, height: 40)) }
      try CGImageDestinationAddImage(to, #require(frame.cgImage), [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: 0.02]] as CFDictionary)
    }
    try #require(CGImageDestinationFinalize(to))
    let (_, whole, small) = try ChatFileNotes.prepare(UUID(), ChatPicked(name: "moves.gif", bytes: made as Data))
    #expect(whole == made as Data && small == whole)
    var seen: [Data?] = []
    for await frame in ChatFileNotes.frames(whole) {
      seen.append(frame.pngData())
      if seen.count == 5 {
        break
      }
    }
    #expect(Set(seen).count == 2)
  }

  /// A real picture of one color, which takes a few kilobytes whatever its size.
  private func blank(_ width: Int, _ tall: Int? = nil) throws -> Data {
    let height = tall ?? width
    func chunk(_ name: String, _ body: Data) -> Data {
      let all = text(name) + body
      return big(body.count) + all + big(Int(all.withUnsafeBytes { crc32(0, $0.baseAddress?.assumingMemoryBound(to: UInt8.self), uInt($0.count)) }))
    }
    let rows = Data(count: height * ((width + 7) / 8 + 1))
    let packed = try Data([0x78, 1]) + ((rows as NSData).compressed(using: .zlib) as Data) + big((rows.count % 65521) << 16 | 1)
    return Data([0x89]) + text("PNG\r\n\u{1A}\n") + chunk("IHDR", big(width) + big(height) + Data([1, 0, 0, 0, 0])) + chunk("IDAT", packed) + chunk("IEND", Data())
  }

  /// Drawn, a few bytes can take more memory than there is.
  @Test func drawsNoneThatIsTooLargeForThisIPhonesMemory() async throws {
    #expect(try ChatFileNotes.shown(small: blank(700)) != nil && ChatFileNotes.shown(small: blank(800)) == nil)
    let large = try ChatFileNotes.prepare(UUID(), ChatPicked(name: "large.png", bytes: blank(2400)))
    #expect(large.file.picture == .init(width: 2400, height: 2400) && large.small.flatMap(ChatFileNotes.shown) != nil)
    // It goes as a file.
    let huge = try ChatFileNotes.prepare(UUID(), ChatPicked(name: "huge.png", bytes: blank(10400)))
    #expect(try huge.file.picture == nil && huge.small == nil && huge.bytes == blank(10400))
    // So does one whose size the server wouldn't take.
    #expect(try ChatFileNotes.prepare(UUID(), ChatPicked(name: "line.png", bytes: blank(8, 100_001))).file.picture == nil)

    let gif = try taken(4200, 4200, as: .gif, nowhere: true)
    let still = try ChatFileNotes.prepare(UUID(), ChatPicked(name: "large.gif", bytes: gif))
    #expect(gif.count < 128 * 1024 && still.small.flatMap(ChatFileNotes.kind) == .jpeg)
    for await _ in ChatFileNotes.frames(gif) {
      Issue.record("Each of its frames takes 70 MB.")
    }
  }

  /// Quick Look draws a page, opens one a link names, and shows a log's colors as letters.
  @Test func opensAPageAndAColoredLogAsPlainWords() async throws {
    let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    func opened(_ name: String, _ words: String, saysSo: Bool = true) async throws -> (name: String, words: String) {
      let place = folder.appending(path: name)
      try Data(words.utf8).write(to: place)
      let shown = try await ChatFile(id: UUID(), name: name, size: words.utf8.count, words: saysSo ? .init(start: words, lines: 1) : nil).readable(at: place)
      return try (shown.lastPathComponent, String(contentsOf: shown, encoding: .utf8))
    }
    #expect(try await opened("plain.log", "try 1") == ("plain.log", "try 1"))
    #expect(try await opened("ci.log", "\u{1B}[32mtry 1\u{1B}[0m") == ("ci.log.txt", "try 1"))
    #expect(try await opened("page.html", "<h1>Hi</h1>") == ("page.html.txt", "<h1>Hi</h1>"))
    #expect(try await opened("Dockerfile", "FROM scratch") == ("Dockerfile.txt", "FROM scratch"))
    for name in ["holiday.webloc", "holiday.url", "holiday.webarchive"] {
      #expect(try await opened(name, "https://example.com", saysSo: false) == ("\(name).txt", "https://example.com"))
    }
    let long = String(repeating: "a", count: 250) + ".html"
    #expect(try await opened(long, "<h1>Hi</h1>", saysSo: false) == ("file.txt", "<h1>Hi</h1>"))
  }

  @Test func saysWhyAFileCannotGo() throws {
    func why(_ picked: ChatPicked) -> String? {
      do {
        _ = try ChatFileNotes.prepare(UUID(), picked)
        return nil
      } catch {
        return error.localizedDescription
      }
    }
    #expect(why(ChatPicked(name: "notes.txt", bytes: Data())) == "notes.txt is empty.")
    #expect(why(ChatPicked(name: "photo.jpg", bytes: Data([0xFF, 0xD8, 0xFF, 0xE1]))) == "photo.jpg is damaged, so where it was taken can’t be left out. Compress it to send it as it is.")
    let large = URL.temporaryDirectory.appending(path: "\(UUID()).zip")
    try Data(count: 21 * 1024 * 1024).write(to: large)
    defer { try? FileManager.default.removeItem(at: large) }
    let picked = try ChatPicked(large)
    #expect(picked.bytes.isEmpty && why(picked)?.hasSuffix(".zip is 22 MB. A file can be up to 20 MB.") == true)
  }

  @Test func saysSizesAndWhatFilesAreInAFewWords() {
    #expect([0, 999, 1000, 9940, 412_300, 3_212_000, 19_922_944, 300_000_000].map(ChatText.size) == ["0 bytes", "999 bytes", "1.0 KB", "9.9 KB", "412 KB", "3.2 MB", "20 MB", "300 MB"])
    #expect(ChatText.part(9_100_000, of: 19_000_000) == "9.1 of 19 MB" && ChatText.part(500_000, of: 19_000_000) == "500 KB of 19 MB")
    let picture = ChatFile(id: UUID(), name: "chart.png", size: 1, picture: .init(width: 1, height: 1)), log = ChatFile(id: UUID(), name: "ci-retry.log", size: 1)
    #expect([[picture], [log], [picture, picture], [log, log], [picture, log], [picture, picture, log], [picture, picture, log, log]].map(ChatText.inShort)
      == ["Picture", "ci-retry.log", "2 pictures", "2 files", "Picture and a file", "2 pictures and a file", "2 pictures and 2 files"])
    #expect(["app.tar.gz", "clip.MOV", "start.cpuprofile", "Main.kt", "ci-retry.log", "Dockerfile", "zip"].map { ChatFile(id: UUID(), name: $0, size: 1).icon }
      == ["file-archive", "file-play", "file-code", "file-code", "file-text", "file-text", "file-text"])
  }
}
