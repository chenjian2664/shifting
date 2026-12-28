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
import { MakerBase, type MakerOptions } from '@electron-forge/maker-base';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rename, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Use macOS's disk image tools directly. The old maker parses a background with an unmaintained image reader. */
export class DiskImage extends MakerBase<Record<string, never>> {
  name = 'dmg';
  defaultPlatforms = ['darwin' as const];

  isSupportedOnCurrentPlatform(): boolean {
    return process.platform === 'darwin';
  }

  async make({ appName, packageJSON, targetArch, dir, makeDir }: Pick<MakerOptions, 'appName' | 'packageJSON' | 'targetArch' | 'dir' | 'makeDir'>): Promise<string[]> {
    const output = join(makeDir, `${appName}-${packageJSON.version}-${targetArch}.dmg`);
    await mkdir(makeDir, { recursive: true });
    const staging = await mkdtemp(join(makeDir, '.dmg-'));
    try {
      const contents = join(staging, 'contents');
      const disk = join(staging, 'image.dmg');
      await mkdir(contents);
      // Preserve the signed bundle's permissions, symlinks and extended attributes.
      await run('/usr/bin/ditto', [join(dir, `${appName}.app`), join(contents, `${appName}.app`)]);
      await symlink('/Applications', join(contents, 'Applications'));
      await run('/usr/bin/hdiutil', ['create', '-quiet', '-volname', appName, '-format', 'ULMO', '-srcfolder', contents, disk]);
      await rename(disk, output);
      return [output];
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
}
