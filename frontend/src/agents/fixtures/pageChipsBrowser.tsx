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
import { flushSync } from 'react-dom';
import type { About } from '../../ContextChip';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { assert, changeInput, element, pastePicture, settle, until } from '../../fixtures/harness';
import AgentTaskScreen from '../AgentTaskScreen';
import AgentTasksView from '../AgentTasksView';
import { prepareAgentInput, prepareNewTaskInput } from '../preparedInput';
import { linksBlock, noteBlock, uploadLine } from '../pageBlocks';
import { createPreviewBridge, PREVIEW_CATALOG } from './previewBridge';
import type { AgentAttachmentDto, Bridge, CreateAgentTaskRequest, StartAgentTurnRequest } from '../../types';
import { workspaceFixture } from '../../workspaces/fixtures/workspace';
import '../../css/base.css';

const PICTURE = 'Picture of “release.yml · Run #42” from https://ci.example.com/runs/42, attached as release-yml-run-42.png';
const OTHER = 'Picture of “Docs” from https://docs.example.com/, attached as docs.png';
const TEXT = 'Text of “release.yml · Run #42” from https://ci.example.com/runs/42:\n```\nnpm ERR! code E403\nnpm ERR! The token used to publish has expired.\n```';
const FILE = 'Text of “Run #42 raw log” from https://ci.example.com/runs/42/raw, saved as .shifting-pages/run-42.txt (1.2 MB). Read the parts you need.';
const LINKS = linksBlock({ title: 'release.yml · Run #42', url: 'https://ci.example.com/runs/42', links: [
  { url: 'https://ci.example.com/runs/41', text: 'The run before' }, { url: 'https://demo.atlassian.net/browse/DEMO-7', text: 'Publishing fails' }] });
const FILE_LINKS = linksBlock({ title: 'Run #42 raw log', url: 'https://ci.example.com/runs/42/raw', links: [{ url: 'https://docs.example.com/tokens', text: '' }] });
const UPLOAD = uploadLine('Q4 report.pdf', { path: '.shifting-pages/Q4-report.pdf', bytes: 2_000_000 });
const image = (id: string, name: string): AgentAttachmentDto => ({ id, name, mediaType: 'image/png', byteSize: 1024, width: 16, height: 16 });

function chips(host: ParentNode): string[] {
  return [...host.querySelectorAll('.page-chips .ctx-chip')].map(chip => chip.textContent ?? '');
}

/** A running task's composer takes what pages attached as chips, sends their lines after the words, and shows the chips once sent. */
async function taskComposer(): Promise<string> {
  const bridge = createPreviewBridge('workspace-1');
  const taskId = bridge.events[0].taskId;
  // The preview's models read text only; this task's reads pictures too.
  bridge.getModelSettings = async () => ({ ...PREVIEW_CATALOG, providers: PREVIEW_CATALOG.providers.map(provider => ({
    ...provider, models: provider.models.map(model => ({ ...model, inputModalities: ['text', 'image'] })),
  })) });
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 32;
  canvas.getContext('2d')?.fillRect(0, 0, 64, 32);
  const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  assert(png !== null, 'The fixture draws a picture');
  const bytes = new Uint8Array(await png.arrayBuffer());
  bridge.readAgentAttachment = async () => ({ mediaType: 'image/png', bytes });
  const { host, root, dispose } = createFixtureRoot();
  host.style.cssText = 'height:760px;width:720px';
  const open = async (): Promise<HTMLTextAreaElement> => {
    flushSync(() => root.render(<AgentTaskScreen workspaceId="workspace-1" taskId={taskId} bridge={bridge} />));
    for (let frame = 0; frame < 60 && host.querySelector('.agt-compose__input:not(:disabled)') === null; frame++) await settle();
    return element<HTMLTextAreaElement>('.agt-compose__input', host, 'The composer must render');
  };
  try {
    let input = await open();
    for (let frame = 0; frame < 10; frame++) await settle();
    // One page at a time, as each attach is its own click.
    for (const [text, attachments] of [[PICTURE, [image('page-picture', 'release-yml-run-42.png')]], [OTHER, [image('other-picture', 'docs.png')]],
      [`${TEXT}\n\n${LINKS}`, []], [`${FILE}\n\n${FILE_LINKS}`, []]] as const) {
      prepareAgentInput(taskId, text, [...attachments]);
      await settle();
    }
    for (let frame = 0; frame < 30 && chips(host).length < 4; frame++) await settle();
    assert(chips(host).length === 4, `Each page shows as a chip: ${chips(host).join(' | ')} / field ${JSON.stringify(input.value.slice(0, 80))} / ${host.querySelector('.agt-notice, [role="alert"]')?.textContent ?? ''}`);
    assert(input.value === '', 'The field keeps only the words: ' + JSON.stringify(input.value));
    assert(JSON.stringify(chips(host)) === JSON.stringify([
      'release.yml · Run #42Picture', 'DocsPicture', 'release.yml · Run #42Page text · 66 characters · 2 links',
      'Run #42 raw logPage text · 1.2 MB · 1 link · in the task\'s folder',
    ]), 'The chips name each page and what it is: ' + chips(host).join(' | '));
    assert(host.querySelector('.agt-draft') === null, 'A page\'s picture is its chip, not a second image tile');
    await until(() => host.querySelectorAll('.page-chips__thumb').length === 2, 'The picture chips show their pictures');

    flushSync(() => root.render(null));
    input = await open();
    await until(() => chips(host).length === 4 && host.querySelectorAll('.page-chips__thumb').length === 2, `A page that was closed has them again when it opens, the pictures with their files: ${chips(host).join(' | ')}`);

    const textChip = [...host.querySelectorAll<HTMLButtonElement>('.ctx-chip__open')].find(open => open.textContent?.includes('66 characters'));
    assert(textChip !== undefined, 'The text chip opens');
    textChip.click();
    await until(() => host.querySelector('[aria-label="Text of release.yml · Run #42"] pre')?.textContent?.includes('code E403') === true, 'Clicking the chip shows the text');
    assert(host.querySelector('[aria-label="Text of release.yml · Run #42"] pre + pre')?.textContent
      === '- Publishing fails · https://demo.atlassian.net/browse/DEMO-7\n- The run before · https://ci.example.com/runs/41', 'The page\'s links stand under its text');
    textChip.click();
    await until(() => host.querySelector('.page-chips__text') === null, 'Clicking again folds it');
    const fileChip = [...host.querySelectorAll<HTMLButtonElement>('.ctx-chip__open')].find(open => open.textContent?.includes('raw log'));
    fileChip?.click();
    await until(() => host.querySelector('[aria-label="Links of Run #42 raw log"]')?.textContent === 'https://ci.example.com/runs/42/raw- https://docs.example.com/tokens',
      'A page whose text is a file opens to its links');

    bridge.pasteAgentAttachments = async () => [image('pasted', 'pasted-image.png')];
    pastePicture(input);
    const pasted = () => host.querySelector<HTMLButtonElement>('[aria-label="Remove image pasted-image.png"]');
    await until(() => pasted() !== null, 'A pasted picture shows over the words');
    pasted()?.click();
    await until(() => pasted() === null, 'It can be taken off again');

    host.querySelector<HTMLButtonElement>('[aria-label="Leave out Docs"]')?.click();
    await until(() => chips(host).length === 3, 'Leaving out the picture removes its chip');
    host.querySelector<HTMLButtonElement>('[aria-label="Leave out Run #42 raw log"]')?.click();
    await until(() => chips(host).length === 2, 'Leaving out a chip removes it');
    assert(bridge.commands.some(command => command.name === 'removeAgentAttachment' && command.args[2] === 'other-picture'), 'Leaving out a picture removes its image');

    changeInput(input, 'Here\'s the failing run.');
    await settle();
    assert(String(input.value) === 'Here\'s the failing run.' && chips(host).length === 2, 'Typing changes only the words');
    const send = await (async () => {
      for (let frame = 0; frame < 30 && host.querySelector<HTMLButtonElement>('[aria-label="Send message"]')?.disabled !== false; frame++) await settle();
      return element<HTMLButtonElement>('[aria-label="Send message"]', host);
    })();
    send.click();
    await until(() => bridge.commands.some(command => command.name === 'startAgentTurn'), 'Send starts a turn');
    const request = bridge.commands.find(command => command.name === 'startAgentTurn')?.args[0] as StartAgentTurnRequest;
    assert(request.message === `Here's the failing run.\n\n${PICTURE}\n\n${TEXT}\n\n${LINKS}`, 'The agent gets the words, then each page\'s line, text and links: ' + JSON.stringify(request.message));
    assert(request.typed === 'Here\'s the failing run.', 'Only the words count as the user\'s: ' + JSON.stringify(request.typed));
    assert(JSON.stringify(request.attachments) === JSON.stringify(['page-picture']), 'The picture goes along: ' + JSON.stringify(request.attachments));
    const bubble = await (async () => {
      for (let frame = 0; frame < 30 && ![...host.querySelectorAll('.agt-user__bubble')].some(each => each.textContent?.includes('the failing run')); frame++) await settle();
      return [...host.querySelectorAll('.agt-user__bubble')].find(each => each.textContent?.includes('the failing run'));
    })();
    assert(bubble !== undefined, 'The sent message shows');
    assert(chips(bubble).length === 2 && !bubble.textContent?.includes('npm ERR!') && !bubble.textContent?.includes('Picture of') && !bubble.textContent?.includes('Added here'),
      'The sent message shows the chips, not the lines: ' + bubble.textContent);
    return 'a task composer shows page chips and sends their lines';
  }
  finally { dispose(); }
}

/** A task whose model can't read pictures refuses a page's picture, as its image button would. */
async function noPictures(): Promise<string> {
  // The preview's models read text only.
  const bridge = createPreviewBridge('workspace-1');
  const taskId = bridge.events[0].taskId;
  const { host, root, dispose } = createFixtureRoot();
  host.style.cssText = 'height:600px;width:600px';
  try {
    flushSync(() => root.render(<AgentTaskScreen workspaceId="workspace-1" taskId={taskId} bridge={bridge} />));
    for (let frame = 0; frame < 60 && host.querySelector('.agt-compose__input:not(:disabled)') === null; frame++) await settle();
    for (let frame = 0; frame < 10; frame++) await settle();
    pastePicture(element<HTMLTextAreaElement>('.agt-compose__input', host));
    await until(() => host.textContent?.includes('can\'t read pictures, so nothing was added') === true, 'The task says why a pasted picture was not added');
    prepareAgentInput(taskId, TEXT);
    await until(() => chips(host).length === 1 && !host.textContent?.includes('can\'t read pictures'), 'What arrives next takes the notice away');
    host.querySelector<HTMLButtonElement>('[aria-label^="Leave out"]')?.click();
    await until(() => chips(host).length === 0, 'The page text is left out');
    prepareAgentInput(taskId, PICTURE, [image('page-picture', 'release-yml-run-42.png')]);
    await until(() => host.textContent?.includes('can\'t read pictures, so nothing was added') === true, 'The task says why nothing was added');
    assert(chips(host).length === 0 && element<HTMLTextAreaElement>('.agt-compose__input', host).value === '', 'Nothing lands in the composer');
    assert(bridge.commands.some(command => command.name === 'removeAgentAttachment' && command.args[2] === 'page-picture'), 'The uploaded picture is removed');
    prepareAgentInput(taskId, TEXT);
    await until(() => chips(host).length === 1, 'Page text still arrives');
    assert(!host.textContent?.includes('can\'t read pictures'), 'What arrives next replaces the notice');
    // It would wait for the task to open again.
    element<HTMLButtonElement>('[aria-label="Leave out release.yml · Run #42"]', host).click();
    await until(() => chips(host).length === 0, 'The chip is left out');

    flushSync(() => root.render(<AgentTasksView workspaceId="workspace-1" bridge={bridge} onOpenTask={() => {}} onOpenReview={() => {}} />));
    await until(() => host.querySelector('[aria-label="Add files or work"]:not(:disabled)') !== null, 'The new task opens');
    // Until its models are read, the box takes a picture and says later when the model can't read it.
    await until(() => host.querySelector('.agt-compose')?.textContent?.includes('5.6 Terra') === true, 'Its model is known');
    pastePicture(element<HTMLTextAreaElement>('[aria-label="Describe a task"]', host));
    await until(() => host.querySelector('.agt-compose')?.textContent?.includes('can\'t read pictures, so nothing was added') === true, 'The new task says why in its box, too');
    return 'a model without pictures says so for a page picture and a pasted one';
  }
  finally { dispose(); }
}

const attachKey = () => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'u', code: 'KeyU', metaKey: true, bubbles: true, cancelable: true }));

/** ⌘U adds the user's own files where the caret is: to a task at once, and to a new task until it starts. Any model takes them. */
async function ownFiles(): Promise<string> {
  const bridge = createPreviewBridge('workspace-1');
  const taskId = bridge.events[0].taskId;
  const asked: unknown[][] = [];
  bridge.pickAgentAttachments = async (...args) => { asked.push(args); return { attachments: [], text: UPLOAD }; };
  const picks = [{ images: [], text: UPLOAD, pageIds: ['report'] }, { images: [], text: '', pageIds: [] }];
  bridge.pickAgentDraftAttachments = async (...args) => { asked.push(args); return picks.shift() ?? { images: [], text: UPLOAD, pageIds: ['again'] }; };
  const dropped: string[] = [];
  bridge.discardPageTextDrafts = async ids => { dropped.push(...ids); };
  const { host, root, dispose } = createFixtureRoot();
  host.style.cssText = 'height:760px;width:900px';
  try {
    flushSync(() => root.render(<AgentTaskScreen workspaceId="workspace-1" taskId={taskId} bridge={bridge} />));
    await until(() => host.querySelector('.agt-compose__input:not(:disabled)') !== null, 'The task opens');
    for (let frame = 0; frame < 10; frame++) await settle();
    const button = element<HTMLButtonElement>('[aria-label="Add files or photos"]', host);
    assert(!button.disabled && button.title.includes('⌘U'), `A model without pictures still takes files: ${button.title}`);
    host.querySelector<HTMLElement>('.agt-compose__input')?.blur();
    attachKey();
    await settle();
    assert(asked.length === 0, 'With the caret elsewhere ⌘U adds nothing');
    element<HTMLTextAreaElement>('.agt-compose__input', host).focus();
    attachKey();
    await until(() => chips(host).length === 1, 'The file shows as a chip');
    assert(chips(host)[0] === 'Q4 report.pdf1.9 MB' && JSON.stringify(asked) === JSON.stringify([[taskId, 'workspace-1', false]]), `By its own name, once: ${chips(host)[0]} ${JSON.stringify(asked)}`);

    asked.length = 0;
    flushSync(() => root.render(<AgentTasksView workspaceId="workspace-1" bridge={bridge} onOpenTask={() => {}} onOpenReview={() => {}} />));
    await until(() => host.querySelector('[aria-label="Add files or work"]:not(:disabled)') !== null, 'The new task opens');
    const input = element<HTMLTextAreaElement>('[aria-label="Describe a task"]', host);
    changeInput(input, 'Check the totals');
    await settle();
    element<HTMLButtonElement>('button[aria-label="Add files or work"]', host).click();
    await settle();
    const rows = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    assert(rows[0].textContent === 'Add files or photos⌘U' && rows.length > 1, `Files come first, then work: ${rows.map(row => row.textContent).join()}`);
    rows[0].click();
    await until(() => chips(host).length === 1 && host.querySelector('[role="menu"]') === null, 'The file waits with the new task');
    assert(input.value === 'Check the totals', 'The words stay as they were');
    input.focus();
    attachKey();
    await until(() => asked.length === 2, '⌘U asks for more');
    await settle();
    assert(chips(host).length === 1, 'Cancelled, it changes nothing');
    host.querySelector<HTMLButtonElement>('[aria-label="Leave out Q4 report.pdf"]')?.click();
    await until(() => chips(host).length === 0 && dropped.join() === 'report', `Left out, the file is let go of: ${dropped.join()}`);
    input.focus();
    attachKey();
    await until(() => chips(host).length === 1, 'It can be added again');
    await until(() => host.querySelector<HTMLButtonElement>('[aria-label="Send — creates the task"]')?.disabled === false, 'The task can start');
    element<HTMLButtonElement>('[aria-label="Send — creates the task"]', host).click();
    await until(() => bridge.commands.some(command => command.name === 'createAgentTask'), 'Send creates the task');
    const request = bridge.commands.find(command => command.name === 'createAgentTask')?.args[0] as CreateAgentTaskRequest;
    assert(request.message === `Check the totals\n\n${UPLOAD}` && JSON.stringify(request.draftPageIds) === '["again"]', `The file goes with it: ${JSON.stringify(request)}`);
    return 'a composer takes the user’s own files';
  }
  finally { dispose(); }
}

/** With no task open, a new task's composer takes the page; long text goes with the task as it is created. */
async function newTask(): Promise<string> {
  const bridge = createPreviewBridge('workspace-1');
  const { host, root, dispose } = createFixtureRoot();
  host.style.cssText = 'height:760px;width:900px';
  try {
    prepareNewTaskInput('workspace-1', { text: FILE, images: [], pageIds: ['page-1'] });
    flushSync(() => root.render(<AgentTasksView workspaceId="workspace-1" bridge={bridge} onOpenTask={() => {}} onOpenReview={() => {}} />));
    await until(() => chips(host).length === 1, 'The new task\'s composer opens with the page\'s chip: ' + chips(host).join(' | '));
    const input = element<HTMLTextAreaElement>('[aria-label="Describe a task"]', host);
    assert(input.value === '', 'The field keeps only the words');
    changeInput(input, 'Why does publish fail?');
    await settle();
    // What Ask hands over joins the box instead of replacing what stands there.
    const answer = noteBlock('What Ask answered', 'The token has expired.');
    prepareNewTaskInput('workspace-1', { text: `Only on main\n\n${answer}\n\n${TEXT}\n\n${LINKS}`, images: [], pageIds: [] });
    await until(() => chips(host).length === 3, 'The answer and its page join the first page: ' + chips(host).join(' | '));
    assert(String(input.value) === 'Why does publish fail?\n\nOnly on main', 'The words join the ones in the box: ' + JSON.stringify(input.value));
    prepareNewTaskInput('workspace-1', { text: PICTURE, images: [{ ...image('page-picture', 'release-yml-run-42.png'), bytes: new Uint8Array([1]) }], pageIds: [] });
    await until(() => host.querySelector('.agt-dock [role="alert"]')?.textContent?.includes('can\'t read pictures, so nothing was added') === true, 'What did not get in is told at the box');
    assert(chips(host).length === 3, 'And the box keeps what it has');
    const send = await (async () => {
      for (let frame = 0; frame < 60 && host.querySelector<HTMLButtonElement>('[aria-label="Send — creates the task"]')?.disabled !== false; frame++) await settle();
      return element<HTMLButtonElement>('[aria-label="Send — creates the task"]', host);
    })();
    send.click();
    await until(() => bridge.commands.some(command => command.name === 'createAgentTask'), 'Send creates the task');
    const request = bridge.commands.find(command => command.name === 'createAgentTask')?.args[0] as CreateAgentTaskRequest;
    assert(request.message === `Why does publish fail?\n\nOnly on main\n\n${FILE}\n\n${answer}\n\n${TEXT}\n\n${LINKS}` && request.typed === 'Why does publish fail?\n\nOnly on main',
      'The message ends with what stood beside the words, which is not the user\'s words: ' + JSON.stringify(request));
    assert(JSON.stringify(request.draftPageIds) === '["page-1"]', 'The page\'s text goes with the new task: ' + JSON.stringify(request.draftPageIds));
    return 'a new task takes a page and sends its text with it';
  }
  finally { dispose(); }
}

/** What was not sent waits until the box opens again, a picture too, also before the models are known that can read it. */
async function comesBack(): Promise<string> {
  const bridge = createPreviewBridge('workspace-1');
  const read = bridge.getModelSettings;
  const slow = Promise.withResolvers<void>();
  bridge.getModelSettings = async (...args) => { await slow.promise; return read(...args); };
  const dropped: string[] = [];
  bridge.discardPageTextDrafts = async ids => { dropped.push(...ids); };
  bridge.discardAgentDraftAttachments = async ids => { dropped.push(...ids); };
  const { host, root, dispose } = createFixtureRoot();
  host.style.cssText = 'height:760px;width:900px';
  const show = (open: boolean, about?: About) => flushSync(() => root.render(open
    ? <AgentTasksView workspaceId="workspace-1" bridge={bridge} onOpenTask={() => {}} onOpenReview={() => {}} mcpAbout={about} /> : null));
  const pictures = () => host.querySelectorAll('.agt-compose img').length;
  try {
    prepareNewTaskInput('workspace-1', { text: `${PICTURE}\n\n${FILE}`, images: [{ ...image('page-picture', 'release-yml-run-42.png'), bytes: new Uint8Array([1]) }], pageIds: ['page-1'] });
    show(true, { kind: 'event', name: 'Release planning', detail: 'Friday 10:00', words: 'About the event “Release planning”: ' });
    await until(() => chips(host).length === 2 && pictures() === 1, `The picture waits for the models: ${chips(host).join(' | ')}`);
    changeInput(element<HTMLTextAreaElement>('[aria-label="Describe a task"]', host), 'Why does it fail?');
    await settle();
    show(false);
    await settle();
    assert(dropped.length === 0, `Nothing is let go of: ${dropped.join()}`);
    show(true);
    await until(() => chips(host).length === 2 && pictures() === 1, `Everything is back: ${chips(host).join(' | ')} ${pictures()}`);
    assert(element<HTMLTextAreaElement>('[aria-label="Describe a task"]', host).value === 'Why does it fail?', 'With the words');
    assert(host.textContent?.includes('Release planning') === true, `And what they are about: ${host.querySelector('.agt-compose')?.textContent}`);
    slow.resolve();
    await until(() => host.textContent?.includes('Choose a model that accepts images or remove the images.') === true, 'A model that reads no pictures says so once it is known');
    // An empty box leaves nothing behind.
    for (let left = chips(host).length; left > 0; left--) {
      host.querySelector<HTMLButtonElement>('.page-chips [aria-label^="Leave out"]')?.click();
      await until(() => chips(host).length === left - 1, 'Each chip can be left out');
    }
    host.querySelector<HTMLButtonElement>('.agt-compose [aria-label^="Remove"]')?.click();
    changeInput(element<HTMLTextAreaElement>('[aria-label="Describe a task"]', host), '');
    await until(() => pictures() === 0 && chips(host).length === 0, `The box is empty: ${chips(host).join(' | ')} ${pictures()}`);
    show(false);
    show(true);
    await settle();
    assert(chips(host).length === 0 && element<HTMLTextAreaElement>('[aria-label="Describe a task"]', host).value === '', 'It opens empty');
    return 'an unsent new task comes back';
  }
  finally { dispose(); }
}

/** Another repository's box takes over the words and what they are about. */
async function movesAlong(): Promise<string> {
  const bridge = createPreviewBridge('workspace-1'), hash = window.location.hash;
  window.bridge = { listWorkspaces: async () => ['repo', 'other'].map((monitoredRepo, index) => workspaceFixture({ id: `workspace-${index + 1}`, monitoredOwner: 'owner', monitoredRepo })) } as unknown as Bridge;
  const { host, root, dispose } = createFixtureRoot();
  host.style.cssText = 'height:760px;width:900px';
  const show = (workspaceId: string, about?: About) => flushSync(() => root.render(<AgentTasksView key={workspaceId} workspaceId={workspaceId} repository="owner/repo" bridge={bridge}
    onOpenTask={() => {}} onOpenReview={() => {}} mcpAbout={about} />));
  const box = () => element<HTMLTextAreaElement>('[aria-label="Describe a task"]', host), about = () => host.querySelector('.agt-compose .ctx-chips')?.textContent ?? '';
  try {
    show('workspace-1', { kind: 'mail', name: 'Upload limits', detail: 'from dana-park', words: 'About the email “Upload limits”: ' });
    await until(() => about().includes('Upload limits'), 'The box says what it is about');
    element<HTMLButtonElement>('.agt-repo-button', host).click();
    await until(() => host.querySelectorAll('[role="option"]').length === 2, 'The repositories show');
    [...host.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(each => each.textContent?.includes('owner/other'))?.click();
    await until(() => about() === '', 'It leaves this box');
    show('workspace-2');
    await until(() => about().includes('Upload limits'), `And stands in the other one, also without a word: ${about()}`);
    changeInput(box(), 'Answer it');
    await settle();
    return 'a new task takes along what it is about';
  }
  finally { dispose(); window.location.hash = hash; }
}

export async function run(): Promise<string> {
  return [await taskComposer(), await noPictures(), await newTask(), await ownFiles(), await comesBack(), await movesAlong()].join('; ');
}
