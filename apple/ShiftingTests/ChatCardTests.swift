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

  @Test(arguments: [200, 401, 403, 404]) func aRefusedReadRemovesTheCardAndItsReviewComments(status: Int) async throws {
    let token = HostingStub.route { _ in StubResponse(status: status, json: status == 200 ? #"{"errors":[{"type":"FORBIDDEN"}]}"# : "{}") }
    defer { HostingStub.forget(token) }
    let client = GitHubClient(account: .sample, token: token, session: HostingStub.session)
    let store = try AppStore(defaults: #require(UserDefaults(suiteName: "card-\(UUID())")), recentFile: nil)
    let github = ChatGitHub()
    let item = Self.comment
    var facts = HostingItem(title: "Private change", author: "author", state: .open, updatedAt: .now)
    let comment = HostingComment(actor: "author", body: "Private comment", at: .now, url: "https://github.com/sample/app/pull/24817#discussion_r42")
    facts.threads = [HostingThread(path: "src/example.ts", line: 42, resolved: false, outdated: false, comments: [comment], id: "thread", canResolve: true)]
    github.show(sample: [item.key: facts], people: [:])
    #expect(github.comment(item, id: 42) != nil)
    await github.read(item, threads: true, with: client)
    #expect(github.isClosed(item))
    #expect(github.item(item, store: store) == nil)
    #expect(github.comment(item, id: 42) == nil)
  }

  @Test func aLateCardCannotFollowSomeoneIntoAnotherSignIn() async throws {
    let defaults = try #require(UserDefaults(suiteName: "card-\(UUID())"))
    let store = AppStore(defaults: defaults, recentFile: nil)
    let pull = try #require(SampleData.pullRequests(now: .now).first { $0.serverHost == "github.com" })
    store.replaceConnectedSnapshots(SampleData.snapshots(now: .now))
    store.rememberOpenedPullRequest(pull)
    let item = ChatItem(repository: pull.repository, number: pull.number)
    let hosting = HostingAccounts(defaults: defaults, tokens: MemoryHostingTokens(), session: HostingStub.session)
    let waiting = DispatchSemaphore(value: 0)
    let token = HostingStub.route { request in
      if request.method == "GET" {
        return StubResponse(json: #"{"login":"first"}"#)
      }
      _ = waiting.wait(timeout: .now() + 3)
      return StubResponse(json: #"{"data":{"repository":{"issueOrPullRequest":{"__typename":"Issue","title":"Private title","issueState":"CLOSED","updatedAt":"2033-05-17T03:33:20Z","author":null}}}}"#)
    }
    let other = HostingStub.route { request in
      if request.method == "GET" {
        return StubResponse(json: #"{"login":"second"}"#)
      }
      return StubResponse(json: #"{"data":{"repository":{"issueOrPullRequest":{"__typename":"Issue","title":"Visible title","issueState":"CLOSED","updatedAt":"2033-05-17T03:33:20Z","author":null}}}}"#)
    }
    defer {
      HostingStub.forget(token)
      HostingStub.forget(other)
    }
    let first = try await hosting.add(provider: .github, serverHost: "github.com", token: token)
    let second = try await hosting.add(provider: .github, serverHost: "github.com", token: other)
    let chats = Chats(server: CompanionServer(), hosting: hosting, defaults: defaults)
    let client = try #require(hosting.client(for: first) as? GitHubClient)
    let task = Task { await chats.github.read(item, threads: false, with: client) }
    try await eventually { HostingStub.requests(token).count == 2 }
    hosting.remove(first)
    waiting.signal()
    await task.value
    #expect(hosting.github == second)
    #expect(store.pullRequests.first?.title == pull.title)
    #expect(chats.github.item(item, store: store) == nil)
    let signedIn = try #require(hosting.client(for: second) as? GitHubClient)
    await chats.github.read(item, threads: false, with: signedIn)
    #expect(chats.github.item(item, store: store)?.title == "Visible title")
  }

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
    let conversation = try #require(chats.state.conversations.keys.first)
    let card = try ChatCards(text: #require(words.url), from: "jane-example", conversation: conversation)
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
