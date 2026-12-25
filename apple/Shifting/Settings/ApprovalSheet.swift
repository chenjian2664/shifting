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
import SwiftUI

/// A device asking to join this phone's account, as a sheet over whatever is open: its six digits, which stay until this phone's person goes on with
/// Approve, then a field for the ones the device shows; or why it can't be let in. A phone is everyone's backup: it approves a new Mac when no
/// other is at hand.
struct ApprovalSheet: View {
  let device: CompanionServer.Asking
  /// With the digits the other device shows; false when they aren't its.
  let approve: (String) -> Bool
  let decline: () -> Void
  @State private var typed = ""
  /// The digits its person compared: with others, as after a break, they compare again.
  @State private var compared: String?
  @State private var problem: String?
  @FocusState private var isTyping: Bool

  /// That the digits match is only the server's word until then: one that put a device of its own between the two would say so before anyone looked.
  private var types: Bool {
    device.confirmed && device.digits != nil && compared == device.digits
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      HStack(spacing: 12) {
        if device.kind == .host {
          CloudMark(size: 32)
        } else {
          DesignIcon(device.kind == .client ? "monitor" : "laptop", size: 16).foregroundStyle(Slate.foreground).slateTile(32)
        }
        VStack(alignment: .leading, spacing: 0) {
          Text("\(device.name) wants to join your account")
            .slateText(SlateText(size: 18, line: 28, weight: .semibold, relativeTo: .headline)).foregroundStyle(Slate.foreground)
          Text(asked).slateCaption()
        }
      }
      if device.full == nil {
        Group {
          if types {
            // Read from the other screen, never from this one: the server could have put a device of its own between the two.
            TextField("000 000", text: $typed).keyboardType(.numberPad).multilineTextAlignment(.center)
              .slateText(SlateText(size: 28, line: 36, weight: .semibold, tracking: 120, mono: true, relativeTo: .title))
              .accessibilityLabel("The digits \(device.name) shows")
              .focused($isTyping).onAppear { isTyping = true }
              .onChange(of: typed) { _, now in
                typed = String(now.filter { ("0" ... "9").contains($0) }.prefix(6))
                if !now.isEmpty {
                  problem = nil
                }
              }
          } else if let digits = device.digits {
            Text("\(digits.prefix(3)) \(digits.dropFirst(3))")
              .slateText(SlateText(size: 28, line: 36, weight: .semibold, tracking: 120, mono: true, relativeTo: .title))
              .foregroundStyle(Slate.foreground).accessibilityLabel(digits.map(String.init).joined(separator: " "))
          } else {
            ProgressView().frame(height: 36)
          }
        }
        .frame(maxWidth: .infinity).padding(16)
        .background(Slate.muted, in: RoundedRectangle(cornerRadius: 10))
        .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(Slate.border, lineWidth: 1) }
      }
      Text(explanation).slateText(.muted).foregroundStyle(Slate.foreground).fixedSize(horizontal: false, vertical: true)
      Button("Approve") {
        guard types else {
          compared = device.digits
          return
        }
        if !approve(typed) {
          problem = typed == device.digits ? "This iPhone can’t let it in now. Approve it on one of your Macs."
            : "These aren’t the right digits. Look at \(device.name) again, and decline it if it really shows these."
          typed = ""
        }
      }
      .buttonStyle(SlateButtonStyle(wide: true)).disabled(device.full != nil || !device.confirmed || types && typed.count < 6)
      Button("Decline", action: decline).buttonStyle(SlateButtonStyle(kind: .outline, wide: true))
      Spacer(minLength: 0)
    }
    .padding(.horizontal, 16).padding(.top, 24).padding(.bottom, 8)
    .presentationDetents([.medium])
    // Opaque like the app's own sheets: the system's see-through one shows the card behind it.
    .presentationBackground(Slate.popover)
    .presentationDragIndicator(.visible)
  }

  private var explanation: String {
    if let full = device.full {
      return "Your account has \(full) devices, the most it can have. Remove one in Shifting’s settings on a Mac to let this one in."
    }
    if let problem {
      return problem
    }
    return (device.kind == .client ? "A client: it can do everything on your own server that your Macs can. " : "")
      + (types ? "Type the digits \(device.name) shows. " : device.confirmed ? "Approve it if \(device.name) shows the same digits. "
        : "Choose They match on \(device.name) if it shows the same digits. ")
      + "Once in, it reaches every computer in your account."
  }

  private var asked: String {
    let minutes = max(0, Int(Date.now.timeIntervalSince(device.askedAt) / 60))
    let ago = minutes < 1 ? "Asked just now" : minutes < 60 ? "Asked \(minutes) min ago" : "Asked \(minutes / 60) h ago"
    return device.address.map { "\(ago) from \($0)" } ?? ago
  }
}

/// Brings up each device asking to join this phone's account over whatever is open; one swiped away comes back only if it asks again.
struct ApprovalSheets: ViewModifier {
  @Environment(CompanionSyncService.self) private var sync
  @State private var setAside: Set<UUID> = []

  func body(content: Content) -> some View {
    content
      .sheet(item: Binding(get: { shown }, set: { value in
        if value == nil, let shown {
          setAside.insert(shown.id)
        }
      })) { device in
        ApprovalSheet(device: device, approve: { sync.server.approve(device, digits: $0) }, decline: { _ = sync.server.decline(device) })
      }
      .onChange(of: sync.server.asking.map(\.id)) { _, asking in setAside.formIntersection(asking) }
  }

  private var shown: CompanionServer.Asking? {
    sync.server.asking.first { !setAside.contains($0.id) }
  }
}
