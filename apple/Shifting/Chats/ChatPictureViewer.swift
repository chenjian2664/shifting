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
import ImageIO
import Photos
import ShiftingSync
import SwiftUI
import UniformTypeIdentifiers

/// A picture of a chat, large. A swipe goes through all of the chat's, the oldest first.
struct ChatPictureViewer: View {
  @Environment(Chats.self) private var chats
  @Environment(Shell.self) private var shell
  @Environment(\.dismiss) private var dismiss
  let start: ChatSharedFile
  /// The page under it, when it's a chat's own or one of its threads'.
  let chat: UUID?
  let thread: UUID?
  /// The one that shows, counted from the one it opened with: more older ones may still come before them all.
  @State private var at: Int?
  @State private var isLarge = false
  @State private var overlays = Overlays()
  @State private var shown: [UUID: ChatKept] = [:]

  var body: some View {
    let key = ChatFileList.Key(which: .pictures, place: chats.state.placeOfFiles(start.conversation))
    let own = chats.state.memo?.id == start.conversation
    let list = key.place.flatMap { chats.state.files(.pictures, in: $0) }
    // Each has its place in the row, so not more than anyone swipes through, whatever the server says.
    let count = min(list?.count ?? 0, 100_000)
    let first = list?.files.firstIndex { $0.id == start.id }
    let current = first.flatMap { list?.files[safe: $0 - (at ?? 0)] } ?? start
    let covered = hidden(current) != nil || chats.coversPictures(of: current.from.id)
    OverlayHost {
      VStack(spacing: 0) {
        HStack(spacing: 8) {
          SlateIconButton(icon: "x", label: String(localized: "Close")) { dismiss() }
          VStack(spacing: 0) {
            Text(own ? ChatMemo.name : current.from.login).slateText(.ui.weight(.semibold)).foregroundStyle(Slate.foreground).lineLimit(1)
            Text("\(ChatTime.day(Date(milliseconds: current.sentAt))), \(ChatTime.clock(Date(milliseconds: current.sentAt)))").slateCaption()
          }
          .frame(maxWidth: .infinity)
          SlateIconButton(icon: "ellipsis", label: String(localized: "More")) { menu(current, covered: covered, own: own) }
        }
        .padding(.horizontal, 8)
        Group {
          if let first {
            pages(list, count, first: first)
          } else {
            picture(start, zoom: $isLarge)
          }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        // Down closes it, unless that moves the picture itself.
        .simultaneousGesture(DragGesture(minimumDistance: 30).onEnded { drag in
          if !isLarge, drag.translation.height > 100, drag.translation.height > 2 * abs(drag.translation.width) {
            dismiss()
          }
        })
        HStack(spacing: 8) {
          SlateIconButton(icon: "share", label: String(localized: "Share")) { chats.load(current.file, overlays) { Overlays.share($0) } }.disabled(covered)
          Text(first.map { String(localized: "\(count - $0 + (at ?? 0)) of \(count)") } ?? "").slateText(.muted).foregroundStyle(Slate.mutedForeground).monospacedDigit().frame(maxWidth: .infinity)
          SlateIconButton(icon: "download", label: String(localized: "Save to Photos")) { chats.saveToPhotos([current.file], overlays) }.disabled(covered)
        }
        .padding(.horizontal, 8)
      }
      .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
      .background(Slate.background)
    }
    .environment(overlays)
    .preferredColorScheme(.dark)
    .onChange(of: current) { previous, _ in
      // Removing the visible picture can move another one under the same scroll position.
      if !chats.state.canOpen(previous) {
        dismiss()
      }
    }
    .onChange(of: chats.state.canOpen(current) && chats.state.canOpen(start), initial: true) { _, available in
      if !available {
        dismiss()
      }
    }
    .task { chats.list(key) }
    // Page by page, until the picture that's open is on one with the ones around it.
    .onChange(of: list.flatMap { held in
      held.files.count < held.count && first.map { $0 - (at ?? 0) + 2 > held.files.count } ?? true ? held.page + 1 : nil
    }, initial: true) { _, page in
      if let page {
        chats.list(key, page: page)
      }
    }
    .modifier(ReadsWholeMemo(place: start.conversation))
  }

  private func hidden(_ shared: ChatSharedFile) -> ChatKept? {
    let why = chats.state.kept(shared)
    return shown[shared.id] == why ? nil : why
  }

  @ViewBuilder private func picture(_ shared: ChatSharedFile, zoom: Binding<Bool>) -> some View {
    if let hidden = hidden(shared) {
      ChatKeptText(why: hidden.words) { shown[shared.id] = hidden }.padding(.horizontal, 24)
    } else {
      ChatLargePicture(shared: shared, isLarge: zoom).id(shared.id)
    }
  }

  private func pages(_ list: ChatFileList?, _ count: Int, first: Int) -> some View {
    ScrollView(.horizontal, showsIndicators: false) {
      LazyHStack(spacing: 0) {
        ForEach(first + 1 - count ..< first + 1, id: \.self) { index in
          Group {
            if let shared = list?.files[safe: first - index] {
              picture(shared, zoom: index == at ? $isLarge : .constant(false))
            } else {
              Spinner(size: 20, color: Slate.mutedForeground)
            }
          }
          .containerRelativeFrame([.horizontal, .vertical])
        }
      }
      .scrollTargetLayout()
    }
    .scrollTargetBehavior(.paging)
    .scrollPosition(id: $at)
    // Once it's there: with VoiceOver on, it stays at the first picture when it's made to start at the second.
    .onAppear { at = at ?? 0 }
    .scrollDisabled(isLarge)
  }

  private func menu(_ current: ChatSharedFile, covered: Bool, own: Bool) {
    var actions = [Overlays.Action(title: own ? String(localized: "Show its note") : String(localized: "Show in chat"), icon: own ? "notebook-pen" : "message-square") {
      dismiss()
      if chat != current.conversation || thread != nil && thread != current.thread {
        shell.open(chat: .chat(current.conversation))
      }
      chats.jump = ChatJump(current)
    }]
    if !covered {
      actions.append(.init(title: String(localized: "Copy picture"), icon: "copy") { chats.copy(current.file, overlays) })
    }
    if current.from.id != chats.me?.id, chats.state.canReport(current.from.id, message: current.message), let message = chats.state.message(current.message, in: current.conversation) {
      actions.append(.init(title: String(localized: "Report message"), icon: "flag") { overlays.sheet { ChatReportSheet(person: current.from, message: message) } })
    }
    overlays.alert(covered ? String(localized: "Picture") : current.file.name, actions: actions)
  }
}

private extension Array {
  subscript(safe index: Int) -> Element? {
    indices.contains(index) ? self[index] : nil
  }
}

/// One picture: its small one until all of it is here. A pinch or a double tap makes it larger.
private struct ChatLargePicture: View {
  @Environment(Chats.self) private var chats
  @Environment(\.accessibilityPlayAnimatedImages) private var plays
  let shared: ChatSharedFile
  @Binding var isLarge: Bool
  @State private var image: UIImage?
  @State private var failed: String?

  var body: some View {
    let covered = chats.coversPictures(of: shared.from.id)
    ZStack {
      if covered {
        ChatCover(count: 1) { chats.showPictures(of: shared.from.id) }.padding(.horizontal, 24)
      } else if let image {
        ZoomingPicture(image: image, fillsWidth: shared.file.picture?.isLong == true, isLarge: $isLarge)
      } else {
        ChatPicture(file: shared.file).aspectRatio(shared.file.shape, contentMode: .fit).overlay {
          if let failed {
            Text(failed).slateText(.muted).foregroundStyle(Slate.foreground).padding(12).background(Slate.popover, in: RoundedRectangle(cornerRadius: Slate.controlRadius)).padding(24)
          } else {
            Spinner(size: 20, color: .white)
          }
        }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .accessibilityElement(children: covered ? .contain : .ignore).accessibilityLabel(shared.file.name).accessibilityAddTraits(.isImage)
    .task(id: covered) {
      guard !covered else { return }
      do {
        // Those passed on the way to another aren't loaded whole.
        try await Task.sleep(for: .milliseconds(150))
        let file = try await chats.open(shared.file)
        let drawn = await Task.detached { Self.drawn(file) }.value
        guard !Task.isCancelled else { return }
        image = drawn
        failed = drawn == nil ? String(localized: "This picture can’t be shown.") : nil
        guard plays, let bytes = try? Data(contentsOf: file, options: .alwaysMapped), ChatFileNotes.kind(bytes) == .gif else { return }
        for await frame in ChatFileNotes.frames(bytes) {
          image = frame
        }
      } catch {
        failed = Task.isCancelled ? nil : error.localizedDescription
      }
    }
    // Large ones take a lot of memory.
    .onDisappear { image = nil }
  }

  /// As sharp as it can be in 64 MB, which a photo of 48 megapixels would take three times.
  private nonisolated static func drawn(_ file: URL) -> UIImage? {
    guard let source = CGImageSourceCreateWithURL(file as CFURL, nil), let size = ChatFileNotes.size(of: source) else { return nil }
    let (width, height) = (Double(size.width), Double(size.height))
    let scale = min(1, (16_000_000 / (width * height)).squareRoot(), 16000 / max(width, height))
    return ChatFileNotes.drawn(source, largest: Int(max(width, height) * scale)).map { UIImage(cgImage: $0) }
  }
}

private struct ZoomingPicture: UIViewRepresentable {
  let image: UIImage
  /// A long one starts at its top, as wide as the screen.
  let fillsWidth: Bool
  @Binding var isLarge: Bool

  func makeUIView(context _: Context) -> ZoomView {
    ZoomView(image, fillsWidth: fillsWidth) { isLarge = $0 }
  }

  /// Only one that moves changes.
  func updateUIView(_ view: ZoomView, context _: Context) {
    view.picture.image = image
  }
}

private final class ZoomView: UIScrollView, UIScrollViewDelegate {
  let picture: UIImageView
  private let fillsWidth: Bool
  private let changed: (Bool) -> Void
  private var fitted = CGSize.zero

  init(_ image: UIImage, fillsWidth: Bool, changed: @escaping (Bool) -> Void) {
    picture = UIImageView(image: image)
    self.fillsWidth = fillsWidth
    self.changed = changed
    super.init(frame: .zero)
    delegate = self
    showsHorizontalScrollIndicator = false
    showsVerticalScrollIndicator = false
    contentInsetAdjustmentBehavior = .never
    addSubview(picture)
    let twice = UITapGestureRecognizer(target: self, action: #selector(tapped))
    twice.numberOfTapsRequired = 2
    addGestureRecognizer(twice)
  }

  @available(*, unavailable) required init?(coder _: NSCoder) {
    fatalError("Not made from a file")
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if bounds.size != fitted, bounds.width > 0, bounds.height > 0, let size = picture.image?.size {
      fitted = bounds.size
      let across = bounds.width / size.width
      minimumZoomScale = fillsWidth ? across : min(across, bounds.height / size.height)
      maximumZoomScale = max(1, 4 * minimumZoomScale)
      zoomScale = minimumZoomScale
      contentOffset = .zero
    }
    // In the middle while it's smaller than the screen.
    picture.center = CGPoint(x: max(contentSize.width, bounds.width) / 2, y: max(contentSize.height, bounds.height) / 2)
  }

  func viewForZooming(in _: UIScrollView) -> UIView? {
    picture
  }

  func scrollViewDidZoom(_: UIScrollView) {
    let isLarge = zoomScale > minimumZoomScale * 1.01
    Task { changed(isLarge) }
  }

  @objc private func tapped(_ tap: UITapGestureRecognizer) {
    guard zoomScale <= minimumZoomScale * 1.01 else { return setZoomScale(minimumZoomScale, animated: true) }
    let place = tap.location(in: picture)
    let scale = min(maximumZoomScale, minimumZoomScale * 2.5)
    let size = CGSize(width: bounds.width / scale, height: bounds.height / scale)
    zoom(to: CGRect(x: place.x - size.width / 2, y: place.y - size.height / 2, width: size.width, height: size.height), animated: true)
  }
}

extension Chats {
  /// Puts a picture on the clipboard as it is.
  func copy(_ file: ChatFile, _ overlays: Overlays) {
    load(file, overlays) { place in
      let type = CGImageSourceCreateWithURL(place as CFURL, nil).flatMap(CGImageSourceGetType) as String?
      try UIPasteboard.general.setData(Data(contentsOf: place), forPasteboardType: type ?? UTType.image.identifier)
      overlays.show(toast: String(localized: "Copied"))
    }
  }

  func saveToPhotos(_ pictures: [ChatFile], _ overlays: Overlays) {
    Task {
      do {
        var places: [URL] = []
        for picture in pictures {
          try await places.append(open(picture))
        }
        guard await PHPhotoLibrary.requestAuthorization(for: .addOnly) == .authorized else {
          overlays.show(toast: String(localized: "Allow Shifting to add photos in Settings first."))
          return
        }
        try await PHPhotoLibrary.shared().performChanges { @Sendable [places] in
          places.forEach { PHAssetCreationRequest.forAsset().addResource(with: .photo, fileURL: $0, options: nil) }
        }
        overlays.show(toast: String(localized: "Saved to Photos"))
      } catch {
        overlays.show(toast: error.localizedDescription)
      }
    }
  }
}
