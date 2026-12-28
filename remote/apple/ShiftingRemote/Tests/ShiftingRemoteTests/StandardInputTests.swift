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
import Testing

struct StandardInputTests {
  @Test func theFirstLineIsReadAloneAndTheRestStays() throws {
    let pipe = Foundation.Pipe()
    try pipe.fileHandleForWriting.write(contentsOf: Data("the key\n{\"id\":1}\n".utf8))
    try pipe.fileHandleForWriting.close()
    #expect(firstLine(of: pipe.fileHandleForReading) == "the key")
    #expect(try pipe.fileHandleForReading.readToEnd() == Data("{\"id\":1}\n".utf8))
  }

  @Test(arguments: ["", "no newline", String(repeating: "k", count: 40) + "\n"]) func whatIsNoShortLineIsNone(text: String) throws {
    let pipe = Foundation.Pipe()
    try pipe.fileHandleForWriting.write(contentsOf: Data(text.utf8))
    try pipe.fileHandleForWriting.close()
    #expect(firstLine(of: pipe.fileHandleForReading, limit: 32) == nil)
  }
}
