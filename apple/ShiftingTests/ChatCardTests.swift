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
@testable import Shifting
import SwiftUI
import Testing
import UIKit

@MainActor
struct ChatCardTests {
  private static let comment = ChatItem(repository: "sample/app", number: 24817)

  /// How tall a comment's card is at this width, its words on one line. A task works on it in every scene but `fix`.
  private func height(_ scene: ChatSample.WorkScene, _ item: ChatItem, width: CGFloat) throws -> CGFloat {
    let store = try AppStore(defaults: #require(UserDefaults(suiteName: "card-\(UUID())")), recentFile: nil)
    let sync = CompanionSyncService(isEnabled: false)
    sync.enterSample(store: store)
    let chats = Chats(server: sync.server)
    chats.show(sample: ChatSample.work(scene))
    var facts = try #require(ChatSample.workItems(scene)[scene.item.key])
    let words = HostingComment(actor: "jane-example", body: "One key each.", at: .now, url: "\(item.pullURL?.absoluteString ?? "")#discussion_r42")
    facts.threads = [HostingThread(path: "src/payments.ts", line: 42, resolved: scene == .resolved, outdated: false, comments: [words], id: "42", canResolve: true)]
    chats.github.show(sample: [item.key: facts], people: [:])
    let card = try ChatCards(text: #require(words.url), from: "jane-example", conversation: #require(chats.state.conversations.keys.first))
      .environment(store).environment(sync).environment(chats).environment(Shell()).environment(Overlays())
    return UIHostingController(rootView: card).sizeThatFits(in: CGSize(width: width, height: 2000)).height
  }

  /// Its first line and its buttons take a line each on every iPhone, however long the number and whatever can be done. The widths are what a card
  /// under someone else's words has on iPhones of 375, 390, 402 and 440 points.
  @Test(arguments: [299, 314, 326, 364] as [CGFloat]) func aCommentsCardIsAsTallAsWithRoomToSpare(width: CGFloat) throws {
    let scenes: [(ChatSample.WorkScene, ChatItem)] = [(.fix, Self.comment), (.fix, ChatSample.WorkScene.fix.item), (.waits, ChatSample.WorkScene.waits.item), (.resolved, Self.comment),
                                                      (.resolved, ChatSample.WorkScene.resolved.item)]
    for (scene, item) in scenes {
      let (here, free) = try (height(scene, item, width: width), height(scene, item, width: 700))
      #expect(here == free && here > 100, "\(scene) \(item.number)")
    }
  }
}
