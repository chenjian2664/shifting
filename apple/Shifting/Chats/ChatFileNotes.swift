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
import CoreTransferable
import ImageIO
import UIKit
import UniformTypeIdentifiers

/// Why a file can't go; one there's no `room` for can once you delete another.
struct ChatFileTrouble: LocalizedError, Equatable {
  let words: String
  var room = false

  var errorDescription: String? {
    words
  }

  static var tooMany: ChatFileTrouble {
    ChatFileTrouble(words: String(localized: "A message can have up to \(ChatLimits.files) files."))
  }

  static func tooLarge(_ name: String, _ size: Int) -> ChatFileTrouble {
    ChatFileTrouble(words: String(localized: "\(name) is \(ChatText.size(size)). A file can be up to 20 MB."))
  }

  static func saysWhere(_ name: String) -> ChatFileTrouble {
    ChatFileTrouble(words: String(localized: "\(name) may say where it was taken, which can’t be left out of a file like this. Compress it to send it as it is."))
  }

  static func damaged(_ name: String) -> ChatFileTrouble {
    ChatFileTrouble(words: String(localized: "\(name) is damaged, so where it was taken can’t be left out. Compress it to send it as it is."))
  }
}

/// A file as it was picked, read whole unless it's too large to go.
struct ChatPicked: Transferable {
  let name: String
  let size: Int
  let bytes: Data
  /// From this iPhone's photos, some kinds of which few apps draw.
  var isPhoto = false

  init(name: String, bytes: Data) {
    self.name = name
    self.bytes = bytes
    size = bytes.count
  }

  init(_ file: URL, isPhoto: Bool = false) throws {
    name = ChatFileNotes.name(file.lastPathComponent)
    self.isPhoto = isPhoto
    // A video can be larger than this iPhone's memory.
    size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
    bytes = size > ChatLimits.file ? Data() : try Data(contentsOf: file)
  }

  /// One from Files, which may still have to come from iCloud.
  init(chosen file: URL) throws {
    let scoped = file.startAccessingSecurityScopedResource()
    defer {
      if scoped {
        file.stopAccessingSecurityScopedResource()
      }
    }
    var failure: NSError?
    var picked: Result<ChatPicked, any Error>?
    NSFileCoordinator().coordinate(readingItemAt: file, error: &failure) { place in picked = Result { try ChatPicked(place) } }
    guard let picked else { throw failure ?? CocoaError(.fileReadUnknown) }
    self = try picked.get()
  }

  static var transferRepresentation: some TransferRepresentation {
    FileRepresentation(importedContentType: .image) { try ChatPicked($0.file, isPhoto: true) }
    FileRepresentation(importedContentType: .movie) { try ChatPicked($0.file) }
  }
}

/// What a file loses before it leaves this iPhone, and what the chat shows of it, by the same rules as the Mac's `fileNotes.ts`.
enum ChatFileNotes {
  /// What kind of picture bytes are by how they start, whatever their name says; nothing else is ever drawn.
  enum Kind {
    case png, jpeg, gif, webp
  }

  static func kind(_ bytes: Data) -> Kind? {
    let start = Data(bytes.prefix(12))
    return start.starts(with: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) ? .png : start.starts(with: [0xFF, 0xD8, 0xFF]) ? .jpeg
      : ["GIF87a", "GIF89a"].contains(ascii(start.prefix(6))) ? .gif : ascii(start.prefix(4)) == "RIFF" && ascii(start.dropFirst(8)) == "WEBP" ? .webp : nil
  }

  /// What goes to the server of a file, and the small one of a picture, which the chat shows.
  static func prepare(_ id: UUID, _ picked: ChatPicked) throws -> (file: ChatFile, bytes: Data, small: Data?) {
    var name = picked.name
    var bytes = picked.bytes
    guard picked.size <= ChatLimits.file else { throw ChatFileTrouble.tooLarge(name, picked.size) }
    guard !bytes.isEmpty else { throw ChatFileTrouble(words: String(localized: "\(name) is empty.")) }
    // As iPhones take them, which few apps draw.
    if isHEIC(bytes) || picked.isPhoto && kind(bytes) == nil {
      guard let jpeg = jpeg(of: bytes) else { throw ChatFileTrouble.damaged(name) }
      bytes = jpeg
      name = (name as NSString).deletingPathExtension + ".jpg"
    }
    if isVideo(bytes) {
      bytes = videoWithoutPlace(bytes)
    }
    guard !maySayWhere(bytes) else { throw ChatFileTrouble.saysWhere(name) }
    guard let kind = kind(bytes) else {
      return (ChatFile(id: id, name: name, size: bytes.count, words: words(bytes)), bytes, nil)
    }
    let clean = withoutNotes(bytes, kind)
    guard let source = CGImageSourceCreateWithData(bytes as CFData, nil), let size = size(of: source), let small = small(of: source, size) else {
      guard let clean else { throw ChatFileTrouble.damaged(name) }
      return (ChatFile(id: id, name: name, size: clean.count), clean, nil)
    }
    let drawn = clean == nil ? drawn(source, largest: max(size.width, size.height)).map { UIImage(cgImage: $0) } : nil
    guard let whole = clean ?? (kind == .jpeg ? drawn?.jpegData(compressionQuality: 0.92) : drawn?.pngData()) else { throw CocoaError(.fileReadCorruptFile) }
    guard whole.count <= ChatLimits.file else { throw ChatFileTrouble.tooLarge(name, whole.count) }
    // iOS draws none anew as a WebP.
    if clean == nil, kind == .webp {
      name = (name as NSString).deletingPathExtension + ".png"
    }
    // A picture that moves does so in the chat too, where it's small enough as it is.
    return (ChatFile(id: id, name: name, size: whole.count, picture: size), whole, kind == .gif && whole.count <= smallest && size.width * size.height <= smallPixels ? whole : small)
  }

  // MARK: Pictures

  /// As it's seen, whichever way its camera was held. Nil for one too large to draw, or to name in a message: a few bytes can claim to be
  /// more than this iPhone has memory for.
  static func size(of source: CGImageSource, most: Int = 100_000_000) -> ChatFile.Picture? {
    guard let facts = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any], let width = facts[kCGImagePropertyPixelWidth] as? Int,
          let height = facts[kCGImagePropertyPixelHeight] as? Int, width > 0, height > 0, max(width, height) <= ChatLimits.side, width * height <= most else { return nil }
    let onItsSide = facts[kCGImagePropertyOrientation] as? Int ?? 1 > 4
    return onItsSide ? ChatFile.Picture(width: height, height: width) : ChatFile.Picture(width: width, height: height)
  }

  /// Someone's small picture, which no app makes as large as this.
  static func shown(small picture: Data) -> UIImage? {
    guard kind(picture) != nil, let source = CGImageSourceCreateWithData(picture as CFData, nil), size(of: source, most: smallPixels) != nil else { return nil }
    return UIImage(data: picture)
  }

  private static let smallPixels = 500_000

  /// A picture upright, its longer side at most this many pixels.
  static func drawn(_ source: CGImageSource, largest: Int) -> CGImage? {
    CGImageSourceCreateThumbnailAtIndex(source, 0, [
      kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceShouldCacheImmediately: true, kCGImageSourceThumbnailMaxPixelSize: largest,
    ] as CFDictionary)
  }

  /// The frames of a picture that moves, as each comes due: all of them at once could take more memory than there is.
  static func frames(_ gif: Data) -> AsyncStream<UIImage> {
    AsyncStream(bufferingPolicy: .bufferingNewest(1)) { frames in
      guard let source = CGImageSourceCreateWithData(gif as CFData, nil), size(of: source, most: 16_000_000) != nil else { return frames.finish() }
      CGAnimateImageDataWithBlock(gif as CFData, nil) { _, frame, stop in
        if case .terminated = frames.yield(UIImage(cgImage: frame)) {
          stop.pointee = true
        }
      }
    }
  }

  /// What a slow line still gets across in one go.
  private static let smallest = 128 * 1024

  /// What the chat shows of a picture, at twice its size there for a sharp screen; of a long one its top.
  private static func small(of source: CGImageSource, _ picture: ChatFile.Picture) -> Data? {
    let (width, height) = (Double(picture.width), Double(picture.height))
    let across = min(width, picture.isLong ? 440 : 800, picture.isLong ? .infinity : 600 * width / height)
    guard let whole = drawn(source, largest: Int(max(across, across * height / width).rounded(.up))),
          let image = picture.isLong ? whole.cropping(to: CGRect(x: 0, y: 0, width: whole.width, height: min(whole.height, whole.width * 260 / 220))) : whole else { return nil }
    let bounds = CGRect(x: 0, y: 0, width: image.width, height: image.height)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    let drawn = UIGraphicsImageRenderer(size: bounds.size, format: format)
    func jpeg(_ quality: Double) -> Data {
      drawn.jpegData(withCompressionQuality: quality) { context in
        UIColor.white.setFill()
        context.fill(bounds)
        UIImage(cgImage: image).draw(in: bounds)
      }
    }
    return [0.8, 0.6].lazy.map(jpeg).first { $0.count <= smallest } ?? jpeg(0.4)
  }

  private static func jpeg(of photo: Data) -> Data? {
    let made = NSMutableData()
    guard let source = CGImageSourceCreateWithData(photo as CFData, nil), let to = CGImageDestinationCreateWithData(made, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
    CGImageDestinationAddImageFromSource(to, source, 0, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
    return CGImageDestinationFinalize(to) ? made as Data : nil
  }

  // MARK: What its camera wrote

  /// It says it goes on after its end.
  private struct EndsEarly: Error {}
  private struct IsTurned: Error {}

  /// A picture without what its camera or an editor wrote about it, such as where it was taken. How it's turned stays, and so do its
  /// colors. Nil where it isn't built as it should be, so nobody can say what's in it, and where it has to be drawn anew: a PNG or a WebP
  /// says how it's turned in its notes alone.
  static func withoutNotes(_ picture: Data, _ kind: Kind) -> Data? {
    let bytes = [UInt8](picture)
    return switch kind {
    case .jpeg: try? jpegWithoutNotes(bytes)
    case .png: try? pngWithoutNotes(bytes)
    case .webp: try? webpWithoutNotes(bytes)
    case .gif: picture
    }
  }

  private static func number(_ bytes: [UInt8], _ at: Int, _ count: Int, little: Bool = false) throws -> Int {
    guard at >= 0, at + count <= bytes.count else { throw EndsEarly() }
    let digits = bytes[at ..< at + count]
    return little ? digits.reversed().reduce(0) { $0 << 8 | Int($1) } : digits.reduce(0) { $0 << 8 | Int($1) }
  }

  private static func ascii(_ bytes: some Sequence<UInt8>) -> String {
    String(decoding: Array(bytes), as: Unicode.ASCII.self)
  }

  /// Everything up to the picture's end but the notes: after it, phones put a second picture or a video, with notes of their own.
  private static func jpegWithoutNotes(_ bytes: [UInt8]) throws -> Data {
    var kept = Data()
    var turned = 1
    var at = 2
    while true {
      let marker = try number(bytes, at + 1, 1)
      guard bytes[at] == 0xFF else { throw EndsEarly() }
      // A marker can have more than one FF before it.
      if marker == 0xFF {
        at += 1
        continue
      }
      if marker == 0xD9 {
        return Data([0xFF, 0xD8]) + (turned == 1 ? Data() : onlyTurned(turned)) + kept + Data([0xFF, 0xD9])
      }
      var end = try at + 2 + max(2, number(bytes, at + 2, 2))
      // The picture's own data ends at the next marker that isn't part of it.
      if marker == 0xDA {
        while end + 1 < bytes.count, bytes[end] != 0xFF || bytes[end + 1] == 0 || (0xD0 ... 0xD7).contains(bytes[end + 1]) {
          end += 1
        }
      }
      guard end <= bytes.count else { throw EndsEarly() }
      let said = bytes[at + 4 ..< end]
      if marker == 0xE1 {
        turned = try turn(Array(said)) ?? turned
      }
      let isNote = marker == 0xFE || (0xE1 ... 0xEF).contains(marker) && marker != 0xEE && !(marker == 0xE2 && ascii(said.prefix(11)) == "ICC_PROFILE")
      if !isNote {
        kept += bytes[at ..< end]
      }
      at = end
    }
  }

  /// How its camera was held, which the notes say; only a JPEG's start with their name.
  private static func turn(_ note: [UInt8]) throws -> Int? {
    let facts = ascii(note.prefix(6)) == "Exif\0\0" ? Array(note.dropFirst(6)) : note
    let order = ascii(facts.prefix(2))
    guard ["II", "MM"].contains(order) else { return nil }
    let little = order == "II"
    let first = try number(facts, 4, 4, little: little)
    for entry in try 0 ..< number(facts, first, 2, little: little) {
      let at = first + 2 + 12 * entry
      if try number(facts, at, 2, little: little) == 0x0112 {
        let turned = try number(facts, at + 8, 2, little: little)
        return (1 ... 8).contains(turned) ? turned : nil
      }
    }
    return nil
  }

  /// Notes that say only how it's turned.
  private static func onlyTurned(_ turned: Int) -> Data {
    Data([0xFF, 0xE1, 0, 34]) + Data("Exif\0\0MM\0*".utf8) + Data([0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, UInt8(turned), 0, 0, 0, 0, 0, 0])
  }

  /// What a PNG and a WebP are drawn from, beside a PNG's parts with a capital first; anything else in one is about it.
  private static let drawn: Set = ["tRNS", "cHRM", "gAMA", "iCCP", "sBIT", "sRGB", "cICP", "mDCV", "mDCv", "cLLI", "cLLi", "bKGD", "pHYs", "acTL", "fcTL", "fdAT",
                                   "VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"]

  private static func pngWithoutNotes(_ bytes: [UInt8]) throws -> Data {
    var kept = Data(bytes.prefix(8))
    var at = 8
    while true {
      let end = try at + 12 + number(bytes, at, 4)
      guard end <= bytes.count else { throw EndsEarly() }
      let name = ascii(bytes[at + 4 ..< at + 8])
      if name == "eXIf", try turn(Array(bytes[at + 8 ..< end - 4])) ?? 1 != 1 {
        throw IsTurned()
      }
      if ("A" ... "Z").contains(name.prefix(1)) || drawn.contains(name) {
        kept += bytes[at ..< end]
      }
      if name == "IEND" {
        return kept
      }
      at = end
    }
  }

  private static func webpWithoutNotes(_ bytes: [UInt8]) throws -> Data {
    let all = try min(bytes.count, 8 + number(bytes, 4, 4, little: true))
    var kept = Data()
    var at = 12
    while at < all {
      let size = try number(bytes, at + 4, 4, little: true)
      guard at + 8 + size <= bytes.count else { throw EndsEarly() }
      let end = at + 8 + size + size % 2
      let name = ascii(bytes[at ..< at + 4])
      if name == "EXIF", try turn(Array(bytes[at + 8 ..< at + 8 + size])) ?? 1 != 1 {
        throw IsTurned()
      }
      if drawn.contains(name) {
        kept += bytes[at ..< min(end, bytes.count)]
      }
      at = end
    }
    // Its head also says whether notes follow.
    if ascii(kept.prefix(4)) == "VP8X" {
      guard kept.count > 8 else { throw EndsEarly() }
      kept[8] &= ~0b1100
    }
    let size = withUnsafeBytes(of: UInt32(4 + kept.count).littleEndian) { Data($0) }
    return Data("RIFF".utf8) + size + Data("WEBP".utf8) + kept
  }

  // MARK: Videos

  static func isHEIC(_ bytes: Data) -> Bool {
    let start = ascii(bytes.prefix(12))
    return start.dropFirst(4).hasPrefix("ftyp") && ["hei", "hev"].contains(start.dropFirst(8).prefix(3)) || ["ftypmif1", "ftypmsf1", "ftypavif", "ftypavis"].contains(start.dropFirst(4))
  }

  static func isVideo(_ bytes: Data) -> Bool {
    let start = ascii(bytes.prefix(12))
    return !isHEIC(bytes) && (["ftyp", "moov", "mdat", "wide", "free", "skip"].contains(start.dropFirst(4).prefix(4)) || bytes.starts(with: [0x1A, 0x45, 0xDF, 0xA3])
      || start.hasPrefix("RIFF") && start.hasSuffix("AVI "))
  }

  /// Where a video was taken, as cameras write it: +37.3349-122.0090+010.000/
  private static let place = try! NSRegularExpression(pattern: #"[+-]\d{2,6}(?:\.\d+)?[+-]\d{3,7}(?:\.\d+)?(?:[+-]\d+(?:\.\d+)?)?(?:CRS[\w:]{1,20})?/"#)

  /// A video whose place is all zeros. It's as long as it was, since the video says by position where each of its parts is.
  static func videoWithoutPlace(_ video: Data) -> Data {
    var bytes = video
    let text = NSString(data: video, encoding: NSISOLatin1StringEncoding) ?? ""
    for match in place.matches(in: text as String, range: NSRange(location: 0, length: video.count)) {
      for index in match.range.lowerBound ..< match.range.upperBound where (0x30 ... 0x39).contains(bytes[index]) {
        bytes[index] = 0x30
      }
    }
    return bytes
  }

  // MARK: What can't be cleaned

  /// Pictures whose notes can't be taken out here, such as a camera's raw ones, by how they start.
  private static let otherPicture = try! NSRegularExpression(pattern: #"\A(?:GIF8|II\*\x00|MM\x00\*|IIR[OS]|MMOR|IIU\x00|FUJIFILM|8BPS|\x00{3}\x0C(?:JXL |jP  )|[\s\S]{4}ftypcrx )"#)
  /// What says in one of those, or in a video, where it was taken: the entry for it among its camera's notes, 0x8825; an editor's name for
  /// it; and what cameras write beside a film.
  private static let placed = try! NSRegularExpression(pattern: #"\x25\x88[\x04\x0D]\x00\x01\x00{3}|\x88\x25\x00[\x04\x0D]\x00{3}\x01|:GPSL|:City|:Location|CMT4II\*|brob(?:Exif|xml )|loci\x00{4}|(?:gpmd|djmd|rtmd|camm)\x00{6}"#)

  /// Whether a file may still say where it was taken, though `videoWithoutPlace` saw it.
  static func maySayWhere(_ bytes: Data) -> Bool {
    func has(_ pattern: NSRegularExpression, _ bytes: Data) -> Bool {
      let text = NSString(data: bytes, encoding: NSISOLatin1StringEncoding) ?? ""
      return pattern.firstMatch(in: text as String, range: NSRange(location: 0, length: text.length)) != nil
    }
    return (has(otherPicture, bytes.prefix(12)) || isVideo(bytes)) && has(placed, bytes)
  }

  // MARK: Words

  /// The first lines of a file that's words, and how many it has; nil for any other, and for one with nothing to read there.
  static func words(_ bytes: Data) -> ChatFile.Words? {
    guard !bytes.prefix(8192).contains(0), let text = String(data: bytes, encoding: .utf8) else { return nil }
    let lines = bytes.count { $0 == 0x0A } + (bytes.last == 0x0A ? 0 : 1)
    // On average, past which nobody reads them as lines: a script or data made small.
    let long = 400
    let first = ChatText.plain(String(text.prefix(10 * ChatLimits.start))).split(separator: "\n", omittingEmptySubsequences: false).prefix(8).map { cut($0, to: long) }.joined(separator: "\n")
    var start = cut(first, to: ChatLimits.start)
    while start.last?.isWhitespace == true {
      start.removeLast()
    }
    return start.allSatisfy(\.isWhitespace) || text.utf16.count / lines > long ? nil : ChatFile.Words(start: String(start), lines: lines)
  }

  /// The whole letters at the start that fit, counted as Java does.
  private static func cut(_ text: some StringProtocol, to units: Int) -> String {
    var start = String(text.prefix(units))
    while start.utf16.count > units {
      start.removeLast()
    }
    return start
  }

  /// A file's name as the server takes it: no path, nothing that can't be read, and no marks that turn the reading order around, by
  /// which a program can pass for a picture.
  static func name(_ given: String) -> String {
    let turning = "\u{061C}\u{200E}\u{200F}\u{202A}\u{202B}\u{202C}\u{202D}\u{202E}\u{2066}\u{2067}\u{2068}\u{2069}".unicodeScalars
    let kept = given.unicodeScalars.filter {
      $0 != "/" && $0 != "\\" && $0.properties.generalCategory != .control && !turning.contains($0)
    }
    let name = cut(String(String.UnicodeScalarView(kept)).trimmingCharacters(in: .whitespacesAndNewlines), to: ChatLimits.fileName)
    return name.isEmpty ? "file" : name
  }
}

extension ChatFile.Picture {
  /// Taller than this many times its width, it shows its top alone in the chat.
  var isLong: Bool {
    Double(height) > 2.5 * Double(width)
  }
}

extension ChatText {
  /// A terminal's color codes start with one.
  private static let colors = try! NSRegularExpression(pattern: "\u{1B}\\[[\\d;?]*[A-Za-z]")

  /// Words as a chat shows them: a log's colors are codes among them.
  static func plain(_ text: String) -> String {
    withoutControls(colors.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: ""))
  }

  /// The server turns away control characters, but line breaks and tabs.
  static func withoutControls(_ text: String) -> String {
    String(String.UnicodeScalarView(text.unicodeScalars.filter { $0 == "\n" || $0 == "\t" || $0.properties.generalCategory != .control }))
  }

  /// As both apps write sizes: "412 KB", "3.2 MB", "19 MB".
  static func size(_ bytes: Int) -> String {
    var value = Double(bytes)
    var unit = 0
    while value >= 1000, unit < 3 {
      value /= 1000
      unit += 1
    }
    return "\(unit == 0 || value >= 10 ? String(Int(value.rounded())) : String(format: "%.1f", value)) \(["bytes", "KB", "MB", "GB"][unit])"
  }

  /// "9.1 of 19 MB"
  static func part(_ there: Int, of size: Int) -> String {
    let whole = Self.size(size)
    let part = Self.size(there)
    let unit = whole.suffix(3)
    return String(localized: "\(part.hasSuffix(unit) ? String(part.dropLast(3)) : part) of \(whole)")
  }

  /// What files are where there's no room to show them, as the server's notifications say it: "Picture", "ci-retry.log", "2 pictures and
  /// a file".
  static func inShort(_ files: [ChatFile]) -> String {
    let pictures = files.count { $0.picture != nil }
    let others = files.count - pictures
    let shown = pictures == 1 ? String(localized: "Picture") : String(localized: "\(pictures) pictures")
    if others == 0 {
      return shown
    }
    if pictures == 0 {
      return others == 1 ? files[0].name : String(localized: "\(others) files")
    }
    return others == 1 ? String(localized: "\(shown) and a file") : String(localized: "\(shown) and \(others) files")
  }
}
