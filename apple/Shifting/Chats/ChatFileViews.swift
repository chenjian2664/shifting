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
import QuickLook
import ShiftingSync
import SwiftUI
import UniformTypeIdentifiers

extension View {
  /// Shows one of a chat's pictures large over the page, or any other file as iOS does. The page is the chat's own, or one of its threads',
  /// when they're given.
  func showsChatFile(_ file: Binding<ChatSharedFile?>, over chat: UUID? = nil, thread: UUID? = nil) -> some View {
    modifier(ShowsChatFile(shared: file, chat: chat, thread: thread))
  }
}

private struct ShowsChatFile: ViewModifier {
  @Environment(Chats.self) private var chats
  @Environment(Overlays.self) private var overlays
  @Binding var shared: ChatSharedFile?
  let chat: UUID?
  let thread: UUID?
  @State private var reading: URL?
  @State private var opened: ChatSharedFile?

  func body(content: Content) -> some View {
    content
      .fullScreenCover(item: Binding { shared?.file.picture == nil ? nil : shared } set: { shared = $0 }) { ChatPictureViewer(start: $0, chat: chat, thread: thread) }
      .onChange(of: shared) { _, now in
        guard let now, now.file.picture == nil else { return }
        shared = nil
        guard chats.state.canOpen(now) else { return }
        opened = now
        chats.load(now.file, overlays) {
          let url = try await now.file.readable(at: $0)
          guard opened == now, chats.state.canOpen(now) else { return }
          reading = url
        }
      }
      .onChange(of: opened.map(chats.state.canOpen)) { _, available in
        if available == false {
          opened = nil
          reading = nil
        }
      }
      .quickLookPreview($reading)
  }
}

extension Chats {
  /// Loads a file and goes on with it, unless it was stopped on the way.
  func load(_ file: ChatFile, _ overlays: Overlays, then next: @escaping @MainActor (URL) async throws -> Void) {
    load([file], overlays) { try await next($0[0]) }
  }

  func load(_ files: [ChatFile], _ overlays: Overlays, then next: @escaping @MainActor ([URL]) async throws -> Void) {
    Task {
      do {
        var places: [URL] = []
        for file in files {
          try await places.append(open(file))
        }
        try await next(places)
      } catch is CancellationError {
      } catch where (error as? URLError)?.code == .cancelled {
      } catch {
        overlays.show(toast: error.localizedDescription)
      }
    }
  }
}

extension ChatFile {
  private func isKind(of kinds: UTType...) -> Bool {
    let type = UTType(filenameExtension: (name as NSString).pathExtension)
    return kinds.contains { type?.conforms(to: $0) == true }
  }

  /// As on the Mac.
  private static let icons = [
    (#"\.(zip|gz|tgz|bz2|xz|zst|tar|7z|rar|jar|dmg|pkg|iso)$"#, "file-archive"),
    (#"\.(mov|mp4|m4v|webm|mkv|avi)$"#, "file-play"),
    (#"\.([cm]?[jt]sx?|java|kt|py|rb|go|rs|c|cc|cpp|h|hpp|mm?|swift|sh|sql|css|html?|svg|xml|json|ya?ml|toml|cpuprofile|patch|diff)$"#, "file-code"),
  ]

  var icon: String {
    Self.icons.first { name.range(of: $0.0, options: [.regularExpression, .caseInsensitive]) != nil }?.1 ?? "file-text"
  }

  /// Quick Look reads words only under a name that says they are, would draw a page or a drawing made by someone else, opens the page a
  /// link names at once, and shows a log's colors as the letters they're written in.
  func readable(at place: URL) async throws -> URL {
    let isColored = words != nil && (try? Data(contentsOf: place, options: .alwaysMapped))?.firstIndex(of: 0x1B) != nil
    guard isColored || isKind(of: .html, .svg, .webArchive, .internetLocation, .internetShortcut) || words != nil && !isKind(of: .text) else { return place }
    // A name can be as long as names get already.
    let named = place.deletingLastPathComponent().appending(path: (place.lastPathComponent.utf8.count > 250 ? "file" : place.lastPathComponent) + ".txt")
    // There already when it was read before.
    if !FileManager.default.fileExists(atPath: named.path) {
      try isColored ? ChatText.plain(String(decoding: Data(contentsOf: place), as: UTF8.self)).write(to: named, atomically: true, encoding: .utf8)
        : FileManager.default.linkItem(at: place, to: named)
    }
    return named
  }

  /// Its place in a chat before it's there, so nothing moves as it comes; a tiny or thin one still has room for a tap.
  var shape: CGSize {
    guard let picture, !picture.isLong else { return CGSize(width: 220, height: 260) }
    let (width, height) = (CGFloat(picture.width), CGFloat(picture.height))
    let scale = min(1, 292 / width, 300 / height)
    return CGSize(width: max(48, width * scale), height: max(48, height * scale))
  }
}

/// A picture's small one from its top left, filling the place it's given. It's held only while that's near the screen, and one that
/// can't be had now is asked for again once this iPhone is connected.
struct ChatPicture: View {
  @Environment(Chats.self) private var chats
  @Environment(\.accessibilityPlayAnimatedImages) private var plays
  let file: ChatFile
  @State private var image: UIImage?
  /// The bytes of one that moves.
  @State private var moving: Data?
  @State private var missing = false
  @State private var near = false
  /// Goes up to have its place looked at again.
  @State private var looks = 0

  private struct Place: Equatable {
    let near: Bool
    let looks: Int
  }

  private struct Wanted: Equatable {
    let near: Bool
    let connected: Bool
  }

  var body: some View {
    Slate.muted
      .overlay(alignment: .topLeading) {
        if let image {
          Image(uiImage: image).resizable().scaledToFill().accessibilityHidden(true)
        }
      }
      .overlay {
        if missing {
          DesignIcon("image-off", size: 20).foregroundStyle(Slate.mutedForeground)
        }
      }
      .clipped()
      .onGeometryChange(for: Place.self) { [looks] proxy in
        Place(near: proxy.bounds(of: .scrollView).map { $0.insetBy(dx: -$0.width, dy: -$0.height).intersects(CGRect(origin: .zero, size: proxy.size)) } ?? true, looks: looks)
      } action: { near = $0.near }
      // SwiftUI doesn't tell of a change that goes back within one frame, as when a chat opens on a busy iPhone, so what it said last may be wrong.
      .task(id: near) {
        try? await Task.sleep(for: .milliseconds(300))
        if !Task.isCancelled {
          looks += 1
        }
      }
      .task(id: Wanted(near: near, connected: chats.state.link == .connected)) {
        guard near else {
          image = nil
          moving = nil
          return
        }
        guard image == nil else { return }
        let bytes = try? await chats.files.smallPicture(file.id)
        let drawn = await bytes.flatMap(ChatFileNotes.shown)?.byPreparingForDisplay()
        guard !Task.isCancelled else { return }
        image = drawn
        missing = drawn == nil
        moving = drawn == nil ? nil : bytes.flatMap { ChatFileNotes.kind($0) == .gif ? $0 : nil }
      }
      .task(id: plays ? moving : nil) {
        guard plays, let moving else { return }
        for await frame in ChatFileNotes.frames(moving) {
          image = frame
        }
      }
  }
}

/// How much of a file has got across, around what stops it.
private struct ChatRing: View {
  let done: Double
  let label: String
  /// Over a picture, or else in a file's tile.
  var over = false
  let stop: () -> Void

  var body: some View {
    let side: CGFloat = over ? 32 : 27
    Button(action: stop) {
      ZStack {
        Circle().stroke(.foreground.opacity(0.25), lineWidth: 2.5)
        Circle().trim(from: 0, to: done).stroke(.foreground, style: StrokeStyle(lineWidth: 2.5, lineCap: .round)).rotationEffect(.degrees(-90))
          .animation(.linear(duration: 0.2), value: done)
        DesignIcon("x", size: 16)
      }
      .frame(width: side, height: side)
      .frame(width: over ? 40 : 36, height: over ? 40 : 36)
      .foregroundStyle(over ? Color.white : Slate.foreground)
      .background(over ? Color.black.opacity(0.6) : .clear, in: Circle())
      .contentShape(Rectangle().inset(by: -4))
    }
    .buttonStyle(.plain).accessibilityLabel(label).accessibilityValue(Text(done, format: .percent.precision(.fractionLength(0))))
  }
}

/// In the place of someone's pictures.
struct ChatCover: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  let count: Int
  let show: () -> Void

  var body: some View {
    let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))
    layout {
      DesignIcon("image-off", size: 20)
      Text(count == 1 ? String(localized: "A picture from someone who isn’t your friend") : String(localized: "\(count) pictures from someone who isn’t your friend"))
        .slateText(SlateText(size: 13, line: 18, relativeTo: .footnote)).frame(maxWidth: .infinity, alignment: .leading)
      Button(action: show) { Text("Show").slateText(.ui).foregroundStyle(Slate.foreground).contentShape(Rectangle().inset(by: -14)) }.buttonStyle(.plain)
    }
    .foregroundStyle(Slate.mutedForeground)
    .padding(.horizontal, 12).padding(.vertical, 14)
    .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(Slate.border, lineWidth: 1) }
  }
}

/// What goes with a message, under its words: a picture in its own shape, several as tiles, and a card for each other file.
struct ChatMessageFiles: View {
  @Environment(Chats.self) private var chats
  let row: ChatRow
  let mine: Bool
  /// Nothing stands above it, so the corner by its writer is a bubble's.
  let first: Bool
  /// The most that several pictures, or a file, take.
  var width: CGFloat = 292
  let look: (ChatFile) -> Void
  let hold: () -> Void

  /// More pictures than this show as five, the last of them with how many more there are.
  private static let most = 6

  var body: some View {
    let pictures = row.files.filter { $0.picture != nil }
    if !pictures.isEmpty {
      if chats.coversPictures(of: row.from.id) {
        ChatCover(count: pictures.count) { chats.showPictures(of: row.from.id) }
      } else {
        let shape = UnevenRoundedRectangle(topLeadingRadius: first && !mine ? 4 : 14, bottomLeadingRadius: 14, bottomTrailingRadius: first && mine ? 4 : 14, topTrailingRadius: 14)
        block(pictures).clipShape(shape)
          // A light picture needs an edge on the light page.
          .overlay { shape.strokeBorder(Slate.foreground.opacity(0.12), lineWidth: 1).allowsHitTesting(false) }
      }
    }
    ForEach(row.files.filter { $0.picture == nil }) { file in
      ChatFileCard(file: file, width: width, stop: stop(file), hold: hold) { look(file) }
    }
  }

  @ViewBuilder private func block(_ pictures: [ChatFile]) -> some View {
    if pictures.count == 1, let picture = pictures.first {
      tile(picture).aspectRatio(picture.shape, contentMode: .fit).frame(maxWidth: picture.shape.width, maxHeight: picture.shape.height)
        .overlay(alignment: .bottomTrailing) {
          if picture.picture?.isLong == true {
            Text("Long picture").slateText(SlateText(size: 12, line: 18, relativeTo: .caption)).foregroundStyle(.white).padding(.horizontal, 6)
              .background(.black.opacity(0.6), in: RoundedRectangle(cornerRadius: 4)).padding(8).allowsHitTesting(false)
          }
        }
    } else {
      let shown = pictures.count > Self.most ? Array(pictures.prefix(Self.most - 1)) : pictures
      let across = [2, 4].contains(pictures.count) ? 2 : 3
      VStack(spacing: 4) {
        ForEach(Array(stride(from: 0, to: shown.count, by: across)), id: \.self) { start in
          HStack(spacing: 4) {
            ForEach(shown[start ..< min(start + across, shown.count)]) { tile($0, more: $0.id == shown.last?.id ? pictures.count - shown.count : 0) }
          }
          .frame(height: across == 2 ? 104 : 88)
        }
      }
      .frame(maxWidth: width)
    }
  }

  private func tile(_ file: ChatFile, more: Int = 0) -> some View {
    ChatPicture(file: file)
      .overlay {
        if more > 0 {
          Slate.scrim.overlay { Text(verbatim: "+\(more)").slateText(.h4).foregroundStyle(.white) }
        }
      }
      .contentShape(Rectangle())
      .onTapGesture { look(file) }
      .onLongPressGesture(minimumDuration: 0.4, perform: hold)
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(more > 0 ? String(localized: "\(file.name) and \(more) more") : file.name)
      .accessibilityAddTraits([.isImage, .isButton]).accessibilityAction { look(file) }
      .overlay {
        if let stop = stop(file), case let there = chats.across[file.id] ?? 0, there < file.size {
          ChatRing(done: Double(there) / Double(file.size), label: String(localized: "Stop sending \(file.name)"), over: true, stop: stop)
        }
      }
  }

  /// Leaves it out of a message that's on its way.
  private func stop(_ file: ChatFile) -> (() -> Void)? {
    guard let outgoing = row.outgoing, !outgoing.unsent else { return nil }
    return { chats.leaveOut(file, of: outgoing.id) }
  }
}

/// A file: its name and how far it is. A tap loads it and shows it, and its button hands it on, such as to Files. One that's words shows
/// how it starts.
private struct ChatFileCard: View {
  let file: ChatFile
  let width: CGFloat
  /// Leaves it out of its message; nil for one that's there.
  let stop: (() -> Void)?
  let hold: () -> Void
  let open: () -> Void

  /// This many of its first lines show.
  private static let lines = 3

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: Slate.insetRadius)
    VStack(alignment: .leading, spacing: 0) {
      ChatFileLine(file: file, stop: stop).padding(8)
      if let words = file.words {
        SlateDivider()
        VStack(alignment: .leading, spacing: 4) {
          Text(words.start.split(separator: "\n", omittingEmptySubsequences: false).prefix(Self.lines).joined(separator: "\n")).slateText(.diff).foregroundStyle(Slate.foreground)
            .fixedSize().frame(minWidth: 0, maxWidth: .infinity, alignment: .leading).clipped()
          if words.lines > Self.lines {
            Text("Show all \(words.lines) lines").slateText(.ui).foregroundStyle(Slate.mutedForeground)
          }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
      }
    }
    .frame(maxWidth: width)
    .background(Slate.card, in: shape).overlay { shape.strokeBorder(Slate.border, lineWidth: 1) }
    .contentShape(shape).onTapGesture(perform: open).onLongPressGesture(minimumDuration: 0.4, perform: hold)
    .accessibilityElement(children: .contain).accessibilityAction(named: "Open", open)
  }
}

/// A file's kind, name and size on one line, with a button to hand it on, or how far it is and what stops it.
struct ChatFileLine: View {
  @Environment(Chats.self) private var chats
  @Environment(Overlays.self) private var overlays
  let file: ChatFile
  /// Before its size, such as who sent it.
  var from: String?
  var stop: (() -> Void)?

  var body: some View {
    // One to send can be stopped before the server has said anything.
    let there = (chats.across[file.id] ?? (stop == nil ? nil : 0)).flatMap { $0 < file.size ? $0 : nil }
    HStack(spacing: 10) {
      ZStack {
        if let there {
          ChatRing(done: Double(there) / Double(max(1, file.size)), label: stop == nil ? String(localized: "Stop loading \(file.name)") : String(localized: "Stop sending \(file.name)"),
                   stop: stop ?? { chats.stopOpening(file) })
        } else {
          DesignIcon(file.icon, size: 16).foregroundStyle(Slate.mutedForeground)
        }
      }
      .frame(width: 36, height: 36).background(Slate.muted, in: RoundedRectangle(cornerRadius: Slate.controlRadius))
      VStack(alignment: .leading, spacing: 0) {
        Text(file.name).slateText(.muted).foregroundStyle(Slate.foreground).lineLimit(1).truncationMode(.middle)
        Text([from, there.map { ChatText.part($0, of: file.size) } ?? ChatText.size(file.size)].compactMap(\.self).joined(separator: " · ")).slateCaption().lineLimit(1).monospacedDigit()
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      if stop == nil, there == nil {
        SlateIconButton(icon: "download", size: 16, label: String(localized: "Save \(file.name)")) { chats.load(file, overlays) { Overlays.share($0) } }.padding(-4)
      }
    }
  }
}

/// What goes with the next words, over them: a picture as it is, and any other file by its name.
struct ChatWaitingFiles: View {
  @Environment(Chats.self) private var chats
  let key: String
  let leftOut: () -> Void

  var body: some View {
    FlowRow {
      ForEach(chats.waiting[key] ?? []) { waiting in
        let shape = RoundedRectangle(cornerRadius: Slate.controlRadius)
        let isCard = waiting.ready.map { $0.picture == nil } ?? false
        let name = waiting.ready?.name ?? waiting.name
        Group {
          if let file = waiting.ready {
            if isCard {
              HStack(spacing: 10) {
                DesignIcon(file.icon, size: 16).foregroundStyle(Slate.mutedForeground).frame(width: 36, height: 36).background(Slate.muted, in: shape)
                VStack(alignment: .leading, spacing: 0) {
                  Text(file.name).slateText(.muted).foregroundStyle(Slate.foreground).lineLimit(1).truncationMode(.middle)
                  Text(ChatText.size(file.size)).slateCaption()
                }
              }
              .padding(.leading, 12).padding(.trailing, 32).frame(maxWidth: 210)
            } else {
              ChatPicture(file: file).frame(width: 64)
            }
          } else {
            Spinner(size: 16, color: Slate.mutedForeground).frame(width: 64)
          }
        }
        .frame(height: 64)
        .clipShape(shape).overlay { shape.strokeBorder(Slate.border, lineWidth: 1) }
        .overlay(alignment: .topTrailing) {
          Button {
            chats.leaveOut(waiting: waiting.id, of: key)
            leftOut()
          } label: {
            DesignIcon("x", size: 12).foregroundStyle(isCard ? Slate.mutedForeground : Slate.primaryForeground).frame(width: 18, height: 18)
              .background(isCard ? .clear : Slate.primary, in: Circle()).padding(4).contentShape(Rectangle().inset(by: -8))
          }
          .buttonStyle(.plain).accessibilityLabel("Leave out \(name)")
        }
        .accessibilityElement(children: .contain).accessibilityLabel(name)
      }
    }
    .padding(.horizontal, 10).padding(.top, 10)
  }
}
