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
import PhotosUI
import SwiftUI

/// What can go with a message: this iPhone's pictures and videos, its camera, and files. iOS draws the pictures itself, so this app sees
/// only the ones that are picked.
struct ChatAddSheet: View {
  @Environment(Overlays.self) private var overlays
  /// How many more the message can have.
  let most: Int
  let camera: () -> Void
  let files: () -> Void
  let add: ([PhotosPickerItem]) -> Void
  @State private var picked: [PhotosPickerItem] = []

  var body: some View {
    HStack(spacing: 8) {
      way("camera", String(localized: "Camera"), camera).disabled(!UIImagePickerController.isSourceTypeAvailable(.camera))
      way("folder", String(localized: "Files"), files)
    }
    PhotosPicker(selection: $picked, maxSelectionCount: most, selectionBehavior: .continuousAndOrdered, matching: .any(of: [.images, .videos]), preferredItemEncoding: .current) { EmptyView() }
      .photosPickerStyle(.inline)
      .photosPickerDisabledCapabilities([.search, .collectionNavigation, .stagingArea, .selectionActions])
      .photosPickerAccessoryVisibility(.hidden, edges: .all)
      .frame(height: 364)
      // It begins with some space of its own.
      .padding(.top, -10).clipShape(RoundedRectangle(cornerRadius: Slate.controlRadius))
    Button(title) {
      overlays.dismiss()
      add(picked)
    }
    .buttonStyle(SlateButtonStyle(wide: true)).disabled(picked.isEmpty)
  }

  private var title: String {
    let videos = picked.count { $0.supportedContentTypes.contains { $0.conforms(to: .movie) } && !$0.supportedContentTypes.contains { $0.conforms(to: .image) } }
    return switch (picked.count, videos) {
    case (0, _): String(localized: "Add")
    case (1, 0): String(localized: "Add 1 picture")
    case let (count, 0): String(localized: "Add \(count) pictures")
    case (1, _): String(localized: "Add 1 video")
    case let (count, videos): videos == count ? String(localized: "Add \(count) videos") : String(localized: "Add \(count) pictures and videos")
    }
  }

  private func way(_ icon: String, _ title: String, _ open: @escaping () -> Void) -> some View {
    Button {
      overlays.dismiss()
      open()
    } label: {
      HStack(spacing: 8) {
        DesignIcon(icon, size: 20)
        Text(title).lineLimit(1).minimumScaleFactor(0.6)
      }
    }
    .buttonStyle(SlateButtonStyle(kind: .secondary, wide: true))
  }
}

/// iOS's camera, for one photo. What it hands over doesn't say where it was taken.
struct ChatCamera: UIViewControllerRepresentable {
  @Environment(\.dismiss) private var dismiss
  let took: (UIImage) -> Void

  func makeUIViewController(context: Context) -> UIImagePickerController {
    let camera = UIImagePickerController()
    camera.sourceType = .camera
    camera.delegate = context.coordinator
    return camera
  }

  func updateUIViewController(_: UIImagePickerController, context _: Context) {}

  func makeCoordinator() -> Coordinator {
    Coordinator(self)
  }

  final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    private let camera: ChatCamera

    init(_ camera: ChatCamera) {
      self.camera = camera
    }

    func imagePickerController(_: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
      (info[.originalImage] as? UIImage).map(camera.took)
      camera.dismiss()
    }

    func imagePickerControllerDidCancel(_: UIImagePickerController) {
      camera.dismiss()
    }
  }
}
