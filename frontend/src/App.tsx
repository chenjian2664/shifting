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
import { Activity, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import { Button, Failure, Loading } from '@shifting/ui/slate';
import { watchHands, watchSoft } from '@shifting/ui/soft';
import { pressedAway } from '@shifting/ui/usePopoverDismiss';
import AppSidebar, { WindowBar, type AppPage } from './AppSidebar';
import AssistantPage from './assistant/AssistantPage';
import AskBar, { focusAskBar } from './assistant/AskBar';
import WaitingTasks from './assistant/WaitingTasks';
import { conversationFromRoute, screenRef } from './assistant/model';
import BrowserRail from './BrowserRail';
import { LeaveGroup, type BrowserGroup } from './BrowserGroup';
import Said, { say } from './said';
import Toast from './Toast';
import { slideWorkList } from './slideWorkList';
import { readWorkListWidth, WorkListEdge } from './WorkListEdge';
import ChatsPage, { useOpenChat } from './chat/ChatsPage';
import { closeCards, dropQuestion, holdsUnsaved, onYes } from './closeCards';
import { sameJson } from './dataCache';
import { errorMessage } from './errorMessage';
import { useChat } from './chat/chatStore';
import { takeFirstChat } from './chat/firstChat';
import { CHAT_ROUTE } from './chat/model';
import { placeLabel, RailPlaces, RailTools, railPlaces } from './RailPlaces';
import FindBar from './FindBar';
import { FocusBreakProvider } from './focus/FocusBreakProvider';
import { TicketNotes } from './jira/JiraHost';
import { JiraTicketLayer } from './jira/JiraScreen';
import { aboutEmail, GmailScreen } from './integrations/google';
import { useGoogle, type GoogleSubject } from '@shifting/google/renderer';
import { waitsForBrowser } from '@shifting/remote/renderer';
import { JIRA_CHANGED, anyJiraConnected, type JiraConnection } from './jira/contracts';
import { AskTicket, askTicket } from './jira/askTicket';
import { PageInView } from './home/hold';
import HoldToasts from './home/HoldToasts';
import HomePage from './home/HomePage';
import WorkPage from './home/WorkPage';
import { MyWorkWatch } from './home/useMyWork';
import { showDecide } from './home/UpFront';
import ReviewRun from './reviews/ReviewRun';
import { SHOW_GROUP_PAGE } from './browserGroups';
import TeamsPage from './teams/TeamsPage';
import { watchMainComposer } from './mainComposer';
import { watchTips } from './tips';
import { GITHUB_ACCOUNT_CHANGED } from './teams/useTeams';
import { reloadHandled } from './home/attention';
import { loadPinned } from './home/pinned';
import { openArtifact } from './artifacts/ArtifactsPage';
import { openGitHubLink, pullRequestFromRoute, pullRequestRoute, zoomReference, ZOOM_REFERENCE, type ZoomedReference } from './githubReference';
import InAppBrowser from './InAppBrowser';
import { BesideEdge, besideFits, besideWidth, readBeside, readBesideWidth, saveBeside, useWindowWidth } from './PageBeside';
import LogoLoading from './LogoLoading';
import { useLeaveOpening } from './Opening';
import { navigationShortcutDirection, type NavigateEvent, type NavigationMode } from './navigationHistory';
import HostingOnboarding from './hosting/HostingOnboarding';
import { CloudGate } from './onboarding/CloudStart';
import SetupFlow from './onboarding/SetupFlow';
import { chatIsOn } from './cloudServer';
import { OPEN_SETUP, SETUP_CHANGED, SETUP_STEPS } from './onboarding/setup';
import SetupShell from './onboarding/SetupShell';
import { AgentAvailabilityProvider, useAgentAvailability } from './agents/availability';
import { useTaskAttention } from './agents/attention';
import { TaskResultReader } from './agents/RunningTasks';
import TaskOverview from './agents/TaskOverview';
import PullsScreen from './pulls/PullsScreen';
import CalendarPage from './calendar/CalendarPage';
import { useCalendarScreen } from './calendar/offers';
import { openCalendarDay } from './calendar/report';
import RecentPage from './recent/RecentPage';
import { useScreenTimeFocus } from './resources/useScreenTimeFocus';
import RecentPalette, { scrollToWrittenText } from './recent/RecentPalette';
import { STARRED_FULL } from './starred/StarButton';
import StarredBox from './starred/StarredBox';
import { starKey } from './starred/model';
import { useStarredPages } from './starred/useStarredPages';
import { recentItemTarget } from './recent/routes';
import { noteOpened, taskIdOf } from './recent/focus';
import { useUsedLast, type UsedThing } from './lastUsed';
import { keepPage, layerKey, useScreenHistory, type Screen } from './screenHistory';
import UsedLast from './UsedLast';
import { hashAhead, keepHash, shownHash } from './useHash';
import { isStored, type GoMatch, type PageMatch } from './search/everything';
import { useLoaded } from './settings/saves';
import SettingsWindow from './settings/SettingsWindow';
import {
  isWorkspaceSection,
  readLastSection,
  rememberSection,
  settingsLocationFromRoute,
  settingsRoute,
  type SettingsSection,
} from './settings/routes';
import type { InAppBrowserState, PullRequestDto, RecentRowDto, RecentWordHitDto, SetupPreferencesDto, StarCard, WindowState, WorkspaceDto } from './types';
import { applyAttentionUpdate } from './attentionUpdates';
import { AccountPullRequestScope, PullRequestWorkspaceProvider } from './pulls/PullRequestWorkspace';
import WorkspaceIssuesScreen from './workspaces/WorkspaceIssuesScreen';
import WorkspacesPage from './workspaces/WorkspacesPage';
import { EPIC_START } from './workspaces/epics';
import WorkspaceShell from './workspaces/WorkspaceShell';
import WorkspaceBar from './workspaces/WorkspaceBar';
import WorkspaceItemLayer from './workspaces/WorkspaceItemLayer';
import { KeptPage, LayerCovered, PageView, ZoomAsPage } from './Zoom';
import { ZoomLayers } from './ZoomLayers';
import { pressWorkList, readWorkListFold, saveWorkListFold, workListAside } from './workListFold';
import { OPEN_AS_PAGE, openFromWorkList, ROUTE_AGAIN, taskPageRoute, type PageTarget } from './workListOpening';
import { readPageOpening } from './pageOpening';
import { AGENDA_CHANGED } from './home/useTodayAgenda';
import type { AppNotice, NoticeSnapshot } from './notices/contracts';
import type { About } from './ContextChip';
import WorkItemsPage from './workitems/WorkItemsPage';
import { pageTarget, repositoryForPages, type AttachTarget } from './pageTarget';
import { askedInput, OPEN_NEW_TASK, openNewTask, prepareAgentInput, type AskedPage } from './agents/preparedInput';
import { holdAttentionPrs, readAttentionPrs } from './home/attentionPrs';
import {
  workspaceIssueRoute,
  workspaceAgentTaskRoute,
  workspaceLocationFromRoute,
  workspacePullRequestRoute,
  workspaceReviewTaskRoute,
  workspaceRoute,
  type WorkspaceTab,
} from './workspaces/model';

type Status = 'checking' | 'needs-pat' | 'needs-setup' | 'ready';

/** What the way back from a web page calls the page under it. */
const PAGE_NAMES: Record<ZoomedReference['kind'], string> = { pull: 'Pull request', issue: 'Issue', jira: 'Ticket', work: 'Work item', task: 'Task', review: 'Review', 'cherry-pick': 'Cherry-pick' };

/** Linked pull requests often name only the repository and number. Keep the page's workspace or account unless the link specifies another. */
function linksToPullPage(target: Extract<PageTarget, { kind: 'pull' }>, page: PageTarget | null, workspace: WorkspaceDto | null): boolean {
  if (page !== null && page.kind !== 'pull') return false;
  const scope = target.workspaceId ?? target.accountId;
  const pageScope = page === null ? workspace?.id : page.workspaceId ?? page.accountId;
  if (scope !== undefined && scope !== pageScope) return false;
  const hash = shownHash();
  const repo = workspace === null ? null : `${workspace.monitoredOwner}/${workspace.monitoredRepo}`;
  return screenRef(page ?? undefined, hash, repo) === screenRef(target, hash, repo);
}

function pageFromRoute(hash: string): AppPage {
  // Jira is a tab of My work, and a ticket's link opens it there.
  if (/^#\/(work|jira)(\?|$)/.test(hash)) return 'work';
  if (hash.startsWith('#/teams?')) return 'teams';
  if (settingsLocationFromRoute(hash) !== null) return 'settings';
  if (conversationFromRoute(hash) !== undefined) return 'assistant';
  if (CHAT_ROUTE.test(hash)) return 'chats';
  if (/^#\/reviews(\/|$)/.test(hash)) return 'reviews';
  const match = /^#\/(home|work-items|recent|calendar|pulls|workspaces|teams|gmail)$/.exec(hash);
  return match ? match[1] as AppPage : 'home';
}

const LAST_WORKSPACE = 'shifting.last-workspace';
const rememberWorkspace = (id: string) => { try { localStorage.setItem(LAST_WORKSPACE, id); } catch { /* remembering is a convenience */ } };
const lastWorkspace = () => { try { return localStorage.getItem(LAST_WORKSPACE); } catch { return null; } };

/** The column of places and web pages at the window's left. */
const RAIL_WIDTH = 40;
const TASK_COMPOSER = 'textarea[aria-label="Describe a task"]';
// A page's own composer, never one in a layer over the page or the Assistant's.
const PAGE_COMPOSER = '.app-shell .agt-compose__input';

function composer(selector: string): HTMLTextAreaElement | undefined {
  return [...document.querySelectorAll<HTMLTextAreaElement>(selector)]
    .find(input => input.checkVisibility() && !input.disabled && !input.closest('[inert]:not(.app-surfaces)'));
}

export default function App() {
  useEffect(watchHands, []);
  useEffect(watchSoft, []);
  useEffect(watchMainComposer, []);
  useEffect(watchTips, []);
  return <AgentAvailabilityProvider><AppContent /></AgentAvailabilityProvider>;
}

function AppContent() {
  const [status, setStatus] = useState<Status>('checking');
  const [setup, setSetup] = useState<SetupPreferencesDto | null>(null);
  const [hostingConnected, setHostingConnected] = useState(false);
  const [githubConnected, setGithubConnected] = useState(false);
  const [revisitSetup, setRevisitSetup] = useState(false);
  // The service was turned on first: chat works, before the rest is set up.
  const [chatsFirst, setChatsFirst] = useState(false);
  const [startupError, setStartupError] = useState<string | null>(null);
  const availability = useAgentAvailability();
  const chatsOnly = chatsFirst && status === 'ready';
  const [place, setPage] = useState<AppPage>('home');
  // With chats alone, every address but Settings' shows them.
  const page = chatsOnly && place !== 'settings' ? 'chats' : place;
  // What the Calendar shows, which a message sent from it names.
  const calendarScreen = useCalendarScreen();
  useScreenTimeFocus();
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const [settingsWorkspaceId, setSettingsWorkspaceId] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceDto | null>(null);
  /** The workspace the page is about while there is none to show: it is still read, or could not be. */
  const [unread, setUnread] = useState<{ id: string; error: string | null } | null>(null);
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('home');
  const [relatedWorkspaceId, setRelatedWorkspaceId] = useState<string | null>(null);
  const [jiraConnections, setJiraConnections] = useState<JiraConnection[]>([]);
  const jiraConnected = anyJiraConnected(jiraConnections);
  const { status: googleStatus } = useGoogle(window.bridge);
  const googleConnected = (googleStatus?.accounts.length ?? 0) > 0;
  const chatOn = useChat(state => state.link !== 'off' && state.link !== 'unknown');
  const placeFlags = useMemo(() => ({ githubConnected, jiraConnected, googleConnected, chatsOnly, chatOn }),
    [githubConnected, jiraConnected, googleConnected, chatsOnly, chatOn]);
  const [initialPr, setInitialPr] = useState<{ repo: string; number: number } | undefined>();
  const [initialWorkspacePrNumber, setInitialWorkspacePrNumber] = useState<number | null>(null);
  const [initialIssueNumber, setInitialIssueNumber] = useState<number | null>(null);
  const [sourceIssueNumber, setSourceIssueNumber] = useState<number | null>(null);
  const [initialAgentTaskId, setInitialAgentTaskId] = useState<string | null>(null);
  const [initialCherryPickId, setInitialCherryPickId] = useState<string | null>(null);
  const [initialAgentReviewId, setInitialAgentReviewId] = useState<string | null>(null);
  const [browser, setBrowser] = useState<InAppBrowserState>({ tabs: [], activeTabId: null, spaces: [{ id: 'default', name: 'Work' }], linksSpace: null });
  const [browserError, setBrowserError] = useState<string | null>(null);
  const [workListFold, setWorkListFold] = useState(readWorkListFold);
  const [workListWidth, setWorkListWidth] = useState(readWorkListWidth);
  // Settings shows its own nav whether or not the work list is hidden; hiding it there lasts until settings closes.
  const [settingsNavHidden, setSettingsNavHidden] = useState(false);
  // The column of places never widens; its foot pops its names out over the page instead, until the pointer leaves.
  const [railPeek, setRailPeek] = useState(false);
  const [notices, setNotices] = useState<AppNotice[]>([]);
  // Home's Decide tells a decision that arrives from the ones already waiting once the first read is in.
  const [noticesRead, setNoticesRead] = useState(false);
  const assistantEnabled = setup?.assistantEnabled === true;
  const assistantAvailable = assistantEnabled && availability.development;
  const browserTab = browser.tabs.find(tab => tab.id === browser.activeTabId) ?? null;
  const browserOpen = browserTab !== null;
  // Groups are spaces with a type; the column, the toolbar and Settings show them apart from the sign-in spaces.
  const browserSpaces = useMemo(() => browser.spaces.filter(space => !space.group), [browser.spaces]);
  const browserGroups = useMemo(() => browser.spaces.flatMap((space): BrowserGroup[] => {
    if (!space.group) return [];
    const tabs = browser.tabs.filter(tab => tab.spaceId === space.id && !tab.private);
    return [{ space, pages: tabs.filter(tab => tab.pinned), loose: tabs.filter(tab => !tab.pinned) }];
  }), [browser.spaces, browser.tabs]);
  const railBrowser = useMemo(() => ({ ...browser, spaces: browserSpaces }), [browser, browserSpaces]);
  const tabGroup = browserGroups.find(group => group.space.id === browserTab?.spaceId) ?? null;
  // Opening a group goes back to the page used last in it.
  const lastGroupPage = useRef<Record<string, string>>({});
  if (tabGroup && browserTab) lastGroupPage.current[tabGroup.space.id] = browserTab.id;
  const [groupNotice, setGroupNotice] = useState<{ id: string; text: string } | null>(null);
  // A page shows over the app, or beside it when chosen and both sides fit right of the rail and the work list.
  const [beside, setBeside] = useState(readBeside);
  const [wantedBesideWidth, setWantedBesideWidth] = useState(readBesideWidth);
  const windowWidth = useWindowWidth();
  /** Whether the column beside the page is away, with a web page beside the app or without. With chats alone there's no work to list. */
  const listAway = (pageBeside: boolean) => page === 'settings' ? settingsNavHidden
    : chatsOnly || workListFold.folded || workListAside(workListFold, windowWidth, pageBeside);
  /** The room for the app and a page beside it, for which the work list may have to step aside first. */
  const room = windowWidth - (page === 'settings' ? 0 : RAIL_WIDTH) - (listAway(true) ? 0 : workListWidth);
  const besideShown = browserOpen && beside && besideFits(room);
  const pageBesideWidth = besideWidth(wantedBesideWidth, room);
  /** A page over the app covers it; one beside it leaves the app live. */
  const appCovered = browserOpen && !besideShown;
  const besideNow = useRef(besideShown);
  besideNow.current = besideShown;
  /** Whether the main area shows one pull request, issue, ticket or task, rather than a place such as Home or a list. */
  const pageNow = useRef(false);
  const browserAction = useCallback((action: Promise<void>) => {
    setBrowserError(null);
    void action.catch(cause => setBrowserError(cause instanceof Error ? cause.message : 'Unable to update web pages.'));
  }, []);
  // A pull request or issue link from a page or another app opens Shifting's own page when it can.
  useEffect(() => window.bridge.onInAppBrowserGitHubLink(({ url, tabId }) => browserAction(openGitHubLink(url,
    () => tabId === null ? window.bridge.openInAppBrowser(url, undefined, true) : window.bridge.inAppNavigate(tabId, url, true)))), [browserAction]);
  useEffect(() => window.bridge.onInAppBrowserCopied(say), []);
  // An empty group opens a New page in it, to find the first page to add.
  const openGroup = useCallback((groupId: string) => {
    const group = browserGroups.find(found => found.space.id === groupId);
    const pages = group === undefined ? [] : [...group.pages, ...group.loose];
    const page = pages.find(tab => tab.id === lastGroupPage.current[groupId]) ?? pages[0];
    setRailPeek(false);
    browserAction(page ? window.bridge.selectInAppBrowserTab(page.id) : window.bridge.newInAppBrowserPage(groupId));
  }, [browserAction, browserGroups]);
  // A Slack card's Open in Slack shows its Slack page beside the app.
  useEffect(() => {
    const show = (event: Event) => {
      const tabId = (event as CustomEvent<unknown>).detail;
      if (typeof tabId !== 'string') return;
      setBeside(true);
      saveBeside(true);
      browserAction(window.bridge.selectInAppBrowserTab(tabId));
    };
    window.addEventListener(SHOW_GROUP_PAGE, show);
    return () => window.removeEventListener(SHOW_GROUP_PAGE, show);
  }, [browserAction]);
  const hidePage = useCallback(() => {
    // The first time a group is hidden, say that its pages go on running.
    if (tabGroup && !groupLeaveTold()) {
      setGroupNotice({ id: tabGroup.space.id, text: `${tabGroup.space.name} is hidden. Its pages keep running.` });
      tellGroupLeave();
    }
    return window.bridge.hideInAppBrowser();
  }, [tabGroup]);
  // The press that brings the app back opens something there, which may have to ask first. The web page goes only after that, and stays on a no.
  const backToApp = useCallback(() => { window.setTimeout(() => onYes(() => browserAction(hidePage()))); }, [browserAction, hidePage]);
  const workspaceRef = useRef(workspace);
  /** The one the page is about, there or not. */
  const placeWorkspace = useRef<string | null>(null);
  // Those opened before show at once, and are read again behind the page.
  const knownWorkspaces = useRef(new Map<string, WorkspaceDto>());
  const updateWorkspace = useCallback((next: WorkspaceDto | null) => {
    workspaceRef.current = next;
    placeWorkspace.current = next?.id ?? null;
    setWorkspace(next);
    setUnread(null);
    if (next === null) return;
    knownWorkspaces.current.set(next.id, next);
    rememberWorkspace(next.id);
  }, []);
  const readWorkspace = useCallback((id: string) => window.bridge.getWorkspace(id).then(next => {
    knownWorkspaces.current.set(id, next);
    if (placeWorkspace.current === id && !sameJson(workspaceRef.current, next)) updateWorkspace(next);
  }, (failure: unknown) => {
    knownWorkspaces.current.delete(id);
    // One that shows stays, with what is typed in it.
    if (placeWorkspace.current === id && workspaceRef.current === null) setUnread({ id, error: errorMessage(failure) });
  }), [updateWorkspace]);
  /** The row of what was asked for and is not there yet, which is marked already. What comes late gives way to what was asked for after it. */
  const [ahead, setAhead] = useState<string | null>(null);
  const asked = useRef(0);
  const askFor = useCallback((row: string | null) => { setAhead(row); return ++asked.current; }, []);
  // The address changes before the page it names can show. Until its workspace is read, for 300 ms at most, the page on screen stays: whatever follows
  // the address hears of it late, and of the last one only. This hears of it first because it listens before the history below and every page.
  useEffect(() => {
    let changes = 0;
    const hold = (event: Event) => {
      if (!event.isTrusted) return;
      const change = ++changes, { hash } = window.location, id = workspaceLocationFromRoute(hash)?.workspaceId;
      const shows = id === undefined || id === workspaceRef.current?.id || knownWorkspaces.current.has(id);
      const asking = askFor(shows ? null : screenRef(undefined, hash, null));
      keepHash(shows ? null : hashAhead() ? shownHash() : new URL((event as HashChangeEvent).oldURL).hash);
      if (shows) return;
      event.stopImmediatePropagation();
      void Promise.race([readWorkspace(id), new Promise(resolve => window.setTimeout(resolve, 300))]).then(() => {
        if (change !== changes) return;
        if (asking === asked.current) setAhead(null);
        keepHash(null);
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      });
    };
    window.addEventListener('hashchange', hold);
    return () => { changes++; keepHash(null); window.removeEventListener('hashchange', hold); };
  }, [askFor, readWorkspace]);
  /** Issues, pull requests and Jira tickets shown over the page, the one opened last on top. */
  const [layers, setLayers] = useState<ZoomedReference[]>([]);
  // What opened as the page beside the work list, over the route's page; navigating leaves it as it leaves layers.
  const [pageLayer, setPageLayer] = useState<PageTarget | null>(null);
  // The last of them stay ready behind what is on screen.
  const [keptPages, setKeptPages] = useState<PageTarget[]>([]);
  if (pageLayer !== null && keptPages[0] !== pageLayer) setKeptPages(keepPage(keptPages, pageLayer));
  const showScreen = ({ page: nextPage, cards, web }: Screen) => {
    setPageLayer(current => current !== null && nextPage !== null && layerKey(current) === layerKey(nextPage) ? current : nextPage);
    // A card already open stays as it is, with what it was asked to do.
    setLayers(current => current.length === 0 && cards.length === 0 ? current
      : cards.map(card => current.find(layer => layerKey(layer) === layerKey(card)) ?? card));
    if (web === browser.activeTabId) return;
    setBrowserError(null);
    return (web === null ? hidePage() : window.bridge.selectInAppBrowserTab(web))
      .catch(cause => setBrowserError(cause instanceof Error ? cause.message : 'Unable to update web pages.'));
  };
  const { canGoBack, canGoForward, goInPage, go, ahead: stepAhead } = useScreenHistory({ page: pageLayer, cards: layers, web: browserTab?.id ?? null, tabs: browser.tabs, show: showScreen });
  const step = useCallback((direction: -1 | 1, inPage = false) => {
    if (inPage && goInPage(direction)) return;
    const next = stepAhead(direction);
    if (next !== null) closeCards(() => { go(direction); }, next.cards.map(layerKey));
  }, [go, goInPage, stepAhead]);
  useEffect(() => window.bridge.onInAppBrowserStep?.(({ direction, inPage }) => step(direction, inPage)), [step]);
  // Coming back from an item or a web page is when a pick may have finished: Today, Lately and Growth read again.
  const over = layers.length + (pageLayer === null ? 0 : 1) + (browserOpen ? 1 : 0);
  const wasOver = useRef(over);
  useEffect(() => {
    if (over < wasOver.current) window.dispatchEvent(new Event(AGENDA_CHANGED));
    wasOver.current = over;
  }, [over]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [usedShown, setUsedShown] = useState(false);
  const [starredOpen, setStarredOpen] = useState(false);
  // A page starred while all eight slots were taken waits in the box for one to be removed.
  const [starredPending, setStarredPending] = useState<StarCard | null>(null);
  const starred = useStarredPages();
  // A null workspace is every workspace's tasks, from a page outside one.
  const [taskSwitcher, setTaskSwitcher] = useState<{ workspaceId: string | null; activeTaskId: string | null } | null>(null);
  // A task composer opened from elsewhere: Google Workspace's "Ask about this" picks the account's MCP server and names an email or event.
  const [mcpLaunch, setMcpLaunch] = useState<{ workspaceId: string; serverId: string | null; about?: About } | null>(null);
  const [googleWorkspaceIds, setGoogleWorkspaceIds] = useState<string[] | null>(null);
  const takeMcpLaunch = useCallback(() => setMcpLaunch(null), []);
  const [composerFocus, setComposerFocus] = useState<{ route: string; workspaceId?: string } | null>(null);
  const [pageComposerFocus, setPageComposerFocus] = useState(false);
  // The Assistant's bar with the caret or an answer, or the list of waiting tasks, is drawn above every page and layer, so their modals give way.
  const [askActive, setAskActive] = useState(false);
  const [waitingActive, setWaitingActive] = useState(false);
  // Where a run of reviews draws its list: the left column, while it shows.
  const [runColumn, setRunColumn] = useState<HTMLElement | null>(null);
  const [windowState, setWindowState] = useState<WindowState>({ fullScreen: false, focused: true });
  const shell = useRef<HTMLDivElement>(null);

  const replaceCurrentRoute = useCallback((hash: string) => {
    // A page that is about to go has no say in the address any more.
    if (hashAhead() || window.location.hash === hash) return;
    window.history.replaceState(window.history.state, '', hash);
  }, []);

  const navigateTo = useCallback((hash: string, mode: NavigationMode) => {
    if (mode === 'replace') replaceCurrentRoute(hash);
    else if (window.location.hash !== hash) window.location.hash = hash;
  }, [replaceCurrentRoute]);

  // What covers the page closes as the new one shows. Opening the one already under it fires no hashchange, so then it closes here.
  const openPage = useCallback((hash: string) => {
    if (window.location.hash !== hash) {
      window.location.hash = hash;
      return;
    }
    // Asked for twice, it is on its way.
    if (hashAhead()) return;
    closeCards(() => {
      askFor(null);
      setLayers([]);
      setPageLayer(null);
      setTaskSwitcher(null);
    });
  }, [askFor]);
  /** Leaves whatever is over the app, a web page included, for a route. */
  const openRoute = useCallback((hash: string) => {
    if (appCovered) backToApp();
    setPaletteOpen(false);
    openPage(hash);
  }, [appCovered, backToApp, openPage]);
  useOpenChat(openRoute);

  // An address closes every card, whatever sets it: a place, a link anywhere, the phone. So it changes only once the cards said yes.
  useEffect(() => {
    const hold = (event: Event) => {
      const { navigationType, hashChange, destination } = event as NavigateEvent;
      if (navigationType !== 'push' || !hashChange || !holdsUnsaved()) return;
      event.preventDefault();
      closeCards(() => {
        // The answer was given in the app, which is where it goes on.
        if (!besideNow.current) backToApp();
        openPage(new URL(destination.url).hash);
      });
    };
    window.navigation.addEventListener('navigate', hold);
    return () => window.navigation.removeEventListener('navigate', hold);
  }, [backToApp, openPage]);

  /** Closes what covers the route. */
  const uncoverRoute = useCallback(() => closeCards(() => {
    openPage(window.location.hash);
    // Pressed twice, a place would go on from the page it has just brought back.
    pressedAway();
  }), [openPage]);
  useEffect(() => {
    window.addEventListener(ROUTE_AGAIN, uncoverRoute);
    return () => window.removeEventListener(ROUTE_AGAIN, uncoverRoute);
  }, [uncoverRoute]);

  useEffect(() => {
    const hash = window.location.hash || takeFirstChat() || '#/home';
    window.history.replaceState(window.history.state, '', hash);
  }, []);

  const initialize = useCallback(async () => {
    try {
      const [hasPat, saved, accounts] = await Promise.all([
        window.bridge.hasPat(),
        window.bridge.getSetupPreferences?.() ?? Promise.resolve({ step: 'COMPLETE' as const, assistantEnabled: true }),
        window.bridge.listHostingAccounts(),
      ]);
      const connected = hasPat || accounts.some(account => account.connected);
      const chats = saved.step !== 'COMPLETE' && await chatIsOn();
      setHostingConnected(connected);
      setGithubConnected(hasPat);
      setSetup(saved);
      setChatsFirst(chats);
      setStatus(chats ? 'ready' : saved.step !== 'COMPLETE' ? 'needs-setup' : connected ? 'ready' : 'needs-pat');
      setStartupError(null);
    }
    catch (failure) { setStartupError(errorMessage(failure)); }
  }, []);

  useEffect(() => { void initialize(); }, [initialize]);
  // The opening screen covers the app until there's a page to show.
  const leaveOpening = useLeaveOpening();
  const drawn = status !== 'checking' || startupError !== null;
  useEffect(() => { if (drawn) leaveOpening(); }, [drawn, leaveOpening]);

  // A GitHub sign-in added or removed in Settings brings Home back or takes it away without a restart.
  useEffect(() => {
    const changed = () => { void window.bridge.hasPat().then(setGithubConnected).catch(() => {}); };
    window.addEventListener(GITHUB_ACCOUNT_CHANGED, changed);
    return () => window.removeEventListener(GITHUB_ACCOUNT_CHANGED, changed);
  }, []);

  useEffect(() => {
    const changed = () => { void window.bridge.getSetupPreferences?.().then(setSetup).catch(() => {}); };
    const reopen = () => { setRevisitSetup(true); setStatus('needs-setup'); };
    window.addEventListener(SETUP_CHANGED, changed);
    window.addEventListener(OPEN_SETUP, reopen);
    return () => { window.removeEventListener(SETUP_CHANGED, changed); window.removeEventListener(OPEN_SETUP, reopen); };
  }, []);

  useEffect(() => {
    let receivedState = false;
    const stopBrowser = window.bridge.onInAppBrowserState(next => {
      receivedState = true;
      setBrowser(next);
    });
    void window.bridge.getInAppBrowserState().then(next => {
      if (!receivedState) setBrowser(next);
    }).catch(cause => setBrowserError(cause instanceof Error ? cause.message : 'Unable to load web pages.'));
    const stopWindowState = window.bridge.onWindowState(setWindowState);
    void window.bridge.getWindowState().then(setWindowState);
    return () => {
      receivedState = true;
      stopBrowser();
      stopWindowState();
    };
  }, []);

  // What turns or shines for as long as work runs holds still behind another app, where it would only keep the window drawing.
  useEffect(() => {
    const root = shell.current;
    if (status !== 'ready' || windowState.focused || root === null) return;
    const endless = () => root.getAnimations({ subtree: true }).filter(each => each.effect?.getComputedTiming().iterations === Infinity);
    const hold = () => endless().forEach(each => each.pause());
    hold();
    root.addEventListener('animationstart', hold);
    return () => {
      root.removeEventListener('animationstart', hold);
      endless().forEach(each => each.play());
    };
  }, [status, windowState.focused]);

  useEffect(() => {
    // A backend that cannot answer yet leaves the lists unmarked; the next mark or read fills them in.
    void reloadHandled().catch(() => {});
    void window.bridge.setPrAttentionPinned?.(loadPinned().map(item => item.key)).catch(() => {});
    // Main sends only the rows that changed; pages still receive the whole list, with unchanged rows kept as they were.
    let shown: ReadonlyMap<number, PullRequestDto> = new Map();
    let reading = 0;
    const publish = (prs: PullRequestDto[]) => {
      shown = new Map(prs.map(pr => [pr.id, pr]));
      window.dispatchEvent(new CustomEvent('shifting:pr-attention-updated', { detail: prs }));
    };
    const stopAttention = window.bridge.onPrAttentionUpdated(update => {
      const read = ++reading;
      const prs = applyAttentionUpdate(shown, update);
      if (prs !== null) {
        holdAttentionPrs(prs, update.etag);
        publish(prs);
        return;
      }
      // An update sent before this page listened, such as before a reload, is missing here: read the whole list once.
      void readAttentionPrs().then(rows => { if (read === reading) publish(rows); }).catch(() => {});
    });
    const stopNotification = window.bridge.onPrNotificationOpen(reference => {
      if (reference.repo.indexOf('/') < 1) return;
      zoomReference({ kind: 'pull', repo: reference.repo, number: reference.number, ...(reference.workspaceId === undefined ? {} : { workspaceId: reference.workspaceId }),
        ...(reference.accountId === undefined ? {} : { accountId: reference.accountId }) });
    });
    return () => { stopAttention(); stopNotification(); };
  }, []);

  useEffect(() => window.bridge.onAssistantToggle?.(open => focusAskBar(open === true)), []);

  // An alert's card is answered in Home's Decide, never in the Assistant: Home shows with nothing over it, that card first.
  useEffect(() => window.bridge.onAssistantOpenCard?.(id => {
    backToApp();
    setPaletteOpen(false);
    closeCards(() => {
      openPage('#/home');
      showDecide(id);
    });
  }), [backToApp, openPage]);

  // ⌘L's box is one floating box among the others: it closes theirs and goes back to the app from a web page, as ⌘J does, and steps aside for them.
  useEffect(() => window.bridge.onStarredToggle?.(() => {
    setStarredPending(null);
    setStarredOpen(open => !open);
  }), []);
  useEffect(() => {
    const full = (event: Event) => {
      setStarredPending((event as CustomEvent<StarCard>).detail);
      setStarredOpen(true);
    };
    window.addEventListener(STARRED_FULL, full);
    return () => window.removeEventListener(STARRED_FULL, full);
  }, []);
  useEffect(() => {
    if (!starredOpen) return;
    setPaletteOpen(false);
    backToApp();
  }, [starredOpen, backToApp]);
  useEffect(() => { if (paletteOpen || browserOpen) setStarredOpen(false); }, [paletteOpen, browserOpen]);
  const openStarred = useCallback((link: ZoomedReference | string) => {
    setStarredOpen(false);
    if (typeof link === 'string') openPage(link);
    else zoomReference(link);
  }, [openPage]);

  useEffect(() => {
    let received = false;
    const show = (state: NoticeSnapshot) => { setNotices(state.notices); setNoticesRead(true); };
    const stop = window.bridge.onAppNotices?.(state => { received = true; show(state); });
    void window.bridge.readAppNotices?.().then(state => { if (!received) show(state); }).catch(() => {});
    return () => { received = true; stop?.(); };
  }, []);

  // A reminder's alert opens the Calendar on its day.
  useEffect(() => window.bridge.onCalendarOpenDay?.(day => {
    backToApp();
    openCalendarDay(day);
  }), [backToApp]);

  useEffect(() => window.bridge.onAppNoticeOpen?.(target => {
    if (target.workItemId) {
      zoomReference({ kind: 'work', workspaceId: target.workspaceId, itemId: target.workItemId });
      return;
    }
    if (target.reviewId === null && !target.artifact) {
      zoomReference({ kind: 'task', taskId: target.taskId, workspaceId: target.workspaceId });
      return;
    }
    backToApp();
    setPaletteOpen(false);
    if (target.artifact) openArtifact(target.workspaceId, target.taskId);
    else if (target.reviewId !== null) openPage(workspaceReviewTaskRoute(target.workspaceId, target.reviewId));
  }), [backToApp, openPage]);

  useEffect(() => {
    if (status !== 'ready') return;
    let request = 0;
    const reload = () => {
      const current = ++request;
      void window.bridge.listJiraConnections().then(connections => {
        if (current === request) setJiraConnections(connections.filter(connection => connection.state === 'connected'));
      }).catch(() => {});
    };
    reload();
    window.addEventListener(JIRA_CHANGED, reload);
    window.addEventListener('focus', reload);
    return () => {
      request++;
      window.removeEventListener(JIRA_CHANGED, reload);
      window.removeEventListener('focus', reload);
    };
  }, [status]);

  useEffect(() => {
    const uncover = () => {
      // A page beside the app stays; what opens shows on the app's side.
      if (!besideNow.current) backToApp();
      setPaletteOpen(false);
      askFor(null);
    };
    const showPage = (target: PageTarget | null) => closeCards(() => {
      uncover();
      setLayers([]);
      // The address's own page has it already, under whatever closes here.
      setPageLayer(target === null || taskPageRoute(target) === window.location.hash ? null : target);
    });
    const open = (event: Event) => {
      const target = (event as CustomEvent<ZoomedReference>).detail;
      // A start, such as an Epic's Run, still opens its composer when its page is already there.
      const asks = target.kind === 'jira' && target.start === true || target.kind === 'pull' && (target.reviewId !== undefined || target.commits !== undefined);
      // A link back to the page under the layers returns to it, as it was, instead of stacking a second copy on top.
      if (pageLayer !== null && layerKey(pageLayer) === layerKey(target)
        || target.kind === 'pull' && !asks && linksToPullPage(target, pageLayer, workspaceRef.current)) {
        showPage(asks ? target : pageLayer);
        return;
      }
      if (!pageNow.current || readPageOpening() === 'fullscreen' || taskPageRoute(target) === window.location.hash) {
        showPage(target);
        return;
      }
      // It is what was asked for last, and would lie unseen over a card that asks.
      dropQuestion();
      uncover();
      // A reference that is already open comes back to the top, as it was, instead of opening twice.
      setLayers(current => [
        ...current.filter(layer => layerKey(layer) !== layerKey(target)),
        (asks ? undefined : current.find(layer => layerKey(layer) === layerKey(target))) ?? target,
      ]);
    };
    const openAsPage = (event: Event) => showPage((event as CustomEvent<PageTarget>).detail);
    window.addEventListener(ZOOM_REFERENCE, open);
    window.addEventListener(OPEN_AS_PAGE, openAsPage);
    return () => {
      window.removeEventListener(ZOOM_REFERENCE, open);
      window.removeEventListener(OPEN_AS_PAGE, openAsPage);
    };
  }, [askFor, backToApp, pageLayer]);

  useEffect(() => {
    if (status !== 'ready') return;
    const leaveWorkspace = () => {
      updateWorkspace(null);
      setInitialWorkspacePrNumber(null);
      setInitialIssueNumber(null);
      setSourceIssueNumber(null);
      setInitialAgentTaskId(null);
      setInitialAgentReviewId(null);
      setInitialCherryPickId(null);
    };
    const applyRoute = () => {
      const settingsLocation = settingsLocationFromRoute(window.location.hash);
      setSettingsSection(settingsLocation?.section ?? null);
      setSettingsWorkspaceId(settingsLocation?.workspaceId ?? null);
      const workspaceLocation = workspaceLocationFromRoute(window.location.hash);
      setRelatedWorkspaceId(workspaceLocation?.relatedWorkspaceId ?? null);
      if (!workspaceLocation) {
        leaveWorkspace();
        const pullRequest = pullRequestFromRoute(window.location.hash), next = pullRequest ? 'pulls' : pageFromRoute(window.location.hash);
        setInitialPr(pullRequest ?? undefined);
        setPage(next);
        // There one can be unwatched or deleted.
        if (next === 'workspaces') knownWorkspaces.current.clear();
        return;
      }
      setPage('workspaces');
      setInitialPr(undefined);
      setWorkspaceTab(workspaceLocation.tab ?? 'home');
      setInitialWorkspacePrNumber(workspaceLocation.pullRequestNumber);
      setInitialIssueNumber(workspaceLocation.issueNumber);
      setSourceIssueNumber(workspaceLocation.sourceIssueNumber ?? null);
      setInitialAgentTaskId(workspaceLocation.agentTaskId);
      setInitialAgentReviewId(workspaceLocation.reviewId ?? null);
      setInitialCherryPickId(workspaceLocation.cherryPickId ?? null);
      const { workspaceId } = workspaceLocation;
      if (workspaceRef.current?.id === workspaceId) return;
      const known = knownWorkspaces.current.get(workspaceId) ?? null;
      updateWorkspace(known);
      placeWorkspace.current = workspaceId;
      if (known === null) setUnread({ id: workspaceId, error: null });
      void readWorkspace(workspaceId);
    };
    const applyHistoryRoute = () => {
      setTaskSwitcher(null);
      applyRoute();
    };
    applyRoute();
    window.addEventListener('hashchange', applyHistoryRoute);
    return () => window.removeEventListener('hashchange', applyHistoryRoute);
  }, [readWorkspace, status, updateWorkspace]);

  useEffect(() => {
    if (status !== 'ready') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen(open => !open);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    const stop = window.bridge.onInAppBrowserSearch?.(() => setPaletteOpen(true));
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      stop?.();
    };
  }, [status]);
  // Another web page in front takes the place of what was open to find one, or to ask.
  const frontPage = browser.activeTabId;
  useEffect(() => {
    if (frontPage === null) return;
    dropQuestion();
    setPaletteOpen(false);
    setTaskSwitcher(null);
  }, [frontPage]);

  useEffect(() => {
    if (status !== 'ready' || appCovered) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const direction = navigationShortcutDirection(event);
      // Inside a code editor or terminal these keys belong to it (indent, outdent).
      if (direction === 0 || (event.target instanceof Element && event.target.closest('.cm-editor, .xterm') !== null)) return;
      event.preventDefault();
      step(direction);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [appCovered, status, step]);

  const selectGlobalPullRequest = useCallback((reference: { repo: string; number: number }, mode: NavigationMode) => {
    const slash = reference.repo.indexOf('/');
    if (slash < 1) return;
    navigateTo(pullRequestRoute({
      owner: reference.repo.slice(0, slash),
      repo: reference.repo.slice(slash + 1),
      number: reference.number,
    }), mode);
  }, [navigateTo]);

  const selectWorkspacePullRequest = useCallback((number: number, mode: NavigationMode) => {
    const current = workspaceRef.current;
    if (current) navigateTo(workspacePullRequestRoute(current.id, number), mode);
  }, [navigateTo]);

  // Closing goes back to what was there before it.
  const closePage = () => { if (!go(-1)) setPageLayer(null); };
  const closeLayer = (key: string) => closeCards(() => setLayers(current => current.filter(layer => layerKey(layer) !== key)),
    layers.map(layerKey).filter(each => each !== key));

  const selectAgentTask = useCallback((taskId: string | null, mode: NavigationMode) => {
    const current = workspaceRef.current;
    if (!current) return;
    navigateTo(taskId === null
      ? workspaceRoute(current.id, 'tasks')
      : workspaceAgentTaskRoute(current.id, taskId), mode);
  }, [navigateTo]);

  // The phone's Open on Mac lands on its task, whichever page is open.
  useEffect(() => window.bridge.onCompanionOpenTask(task => navigateTo(workspaceAgentTaskRoute(task.workspaceId, task.taskId), 'push')), [navigateTo]);

  const selectWorkspaceIssue = useCallback((number: number, mode: NavigationMode) => {
    const current = workspaceRef.current;
    if (current) navigateTo(workspaceIssueRoute(current.id, number), mode);
  }, [navigateTo]);

  /** Whether there is somewhere to open it: not a ticket of a Jira that is not connected and that has no web address either. */
  const openRecentItem = async (item: Pick<RecentRowDto, 'type' | 'itemKey' | 'workspaceId' | 'htmlUrl' | 'repo' | 'number'>, textId: string | null,
    fromWorkList = false): Promise<boolean> => {
    setPaletteOpen(false);
    let target = recentItemTarget(item, jiraConnections);
    if (target === null && item.type === 'JIRA') {
      // Connected a moment ago, perhaps.
      const asking = askFor(item.itemKey);
      const connections = await window.bridge.listJiraConnections().finally(() => { if (asking === asked.current) setAhead(null); });
      if (asking !== asked.current) return true;
      target = recentItemTarget(item, connections);
      if (target === null) {
        if (item.htmlUrl) browserAction(window.bridge.openInAppBrowser(item.htmlUrl));
        return Boolean(item.htmlUrl);
      }
    }
    if (target === null) return true;
    const taskId = fromWorkList ? taskIdOf(item) : undefined;
    if (taskId !== undefined && item.workspaceId !== null) openFromWorkList({ kind: 'task', workspaceId: item.workspaceId, taskId });
    else if (typeof target === 'string') openPage(target);
    else if (fromWorkList) openFromWorkList(target);
    else zoomReference(target);
    if (item.type === 'PULL_REQUEST') scrollToWrittenText(textId);
    return true;
  };
  /** Outside the work list, which says it itself, one line says why nothing opened. */
  const orSay = (opening: Promise<boolean>) => void opening.then(opened => { if (!opened) say('Jira is not connected'); }, (failure: unknown) => say(errorMessage(failure)));
  // Whatever opens from ⌘K or a list joins the work list's Focus at once; a row already there keeps its place.
  const openRecentRow = (row: RecentRowDto, fromWorkList = false): Promise<boolean> => {
    const now = new Date().toISOString();
    noteOpened(isStored(row) ? { ...row, reasonLabel: 'Opened', touchedAt: now, actedAt: now } : row);
    return openRecentItem(row, row.textId, fromWorkList);
  };
  const openFoundPage = (item: PageMatch | GoMatch) => {
    setPaletteOpen(false);
    browserAction(item.kind === 'page' ? window.bridge.selectInAppBrowserTab(item.tab.id)
      : item.kind === 'visit' ? window.bridge.openInAppBrowser(item.page.url, item.page.spaceId)
      : window.bridge.openInAppBrowser(item.kind === 'mark' ? item.bookmark.url ?? '' : item.url));
  };
  const openRecentWordHit = (hit: RecentWordHitDto) => {
    noteOpened({ id: hit.id, type: hit.type, itemKey: hit.itemKey, number: hit.number, title: hit.title ?? hit.sentence, repo: hit.repo, workspaceId: hit.workspaceId,
      mine: true, touchedAt: new Date().toISOString(), actedAt: new Date().toISOString(), reason: 'READ', reasonLabel: 'Opened', htmlUrl: hit.htmlUrl, subtitle: null, snippet: null, textId: hit.id, pullRequest: null });
    orSay(openRecentItem(hit, hit.id));
  };

  const settingsWorkspaces = useLoaded(() => window.bridge.listWorkspaces(), page === 'settings');
  // A bare `#/settings` reopens whichever page was last open.
  const settingsPage = page === 'settings' ? settingsSection ?? readLastSection() : null;
  const settingsWorkspace = settingsWorkspaces.value?.find(candidate => candidate.id === settingsWorkspaceId)
    ?? settingsWorkspaces.value?.[0]
    ?? null;

  useEffect(() => {
    if (settingsPage === null) {
      setSettingsNavHidden(false);
      return;
    }
    rememberSection(settingsPage);
  }, [settingsPage]);

  // Settings takes the whole left side: its nav in place of the work list, and no column of places beside it.
  const inSettings = settingsPage !== null;
  const listHidden = listAway(besideShown);
  const listAside = workListAside(workListFold, windowWidth, besideShown);
  const toggleList = useCallback(() => {
    if (chatsOnly && !inSettings || shell.current === null) return;
    slideWorkList(shell.current, () => flushSync(() => {
      // Keep the divider where it is. Folding gives the space back to the app,
      // even when the browser's preferred width was clamped to fit.
      if (besideShown && !listHidden) setWantedBesideWidth(pageBesideWidth);
      if (inSettings) setSettingsNavHidden(value => !value);
      else {
        const next = pressWorkList(workListFold, listAside);
        setWorkListFold(next);
        saveWorkListFold(next);
      }
    }));
  }, [besideShown, chatsOnly, listAside, listHidden, pageBesideWidth, inSettings, workListFold]);
  const putBeside = (on: boolean) => {
    const put = () => { setBeside(on); saveBeside(on); };
    if (shell.current !== null && listAway(on && besideFits(room)) !== listHidden) slideWorkList(shell.current, () => flushSync(put), true);
    else put();
  };

  const goToSettings = useCallback((section: SettingsSection, workspaceId?: string | null) => {
    window.location.hash = settingsRoute(
      section,
      isWorkspaceSection(section) ? (workspaceId ?? settingsWorkspace?.id ?? settingsWorkspaceId) : null,
    );
  }, [settingsWorkspace, settingsWorkspaceId]);

  const navigatePage = useCallback((next: AppPage) => {
    // Settings inside a workspace edits that workspace, from either the sidebar or the menu.
    if (next === 'settings' && workspace !== null) {
      setSettingsWorkspaceId(workspace.id);
      navigateTo(settingsRoute('ws-repository', workspace.id), 'push');
      return;
    }
    if (next === page && workspace === null && unread === null && !hashAhead()) return;
    setPage(next);
    updateWorkspace(null);
    navigateTo(`#/${next}`, 'push');
  }, [navigateTo, page, unread, updateWorkspace, workspace]);

  // Replaced, not pushed: a pushed redirect leaves the Home entry behind, so Back lands on it and bounces again.
  useEffect(() => {
    if (status === 'ready' && !githubConnected && page === 'home') {
      setPage('workspaces');
      replaceCurrentRoute('#/workspaces');
    }
  }, [githubConnected, page, replaceCurrentRoute, status]);
  // Turned off, chat leaves nothing here but the rest to set up.
  const chatOff = useChat(state => state.link === 'off');
  useEffect(() => {
    if (!chatsOnly || !chatOff || page !== 'chats') return;
    setChatsFirst(false);
    setStatus('needs-setup');
  }, [chatOff, chatsOnly, page]);

  // "Ask about this" runs in a repository workspace: the one used last, else the first. Read when Gmail or the Calendar opens.
  useEffect(() => {
    if (page !== 'gmail' && page !== 'calendar') return;
    let current = true;
    void window.bridge.listWorkspaces().then(list => { if (current) setGoogleWorkspaceIds(list.map(item => item.id)); }).catch(() => {});
    return () => { current = false; };
  }, [page]);
  const askAboutGoogle = useCallback(async (subject: GoogleSubject) => {
    // The Calendar asks its own Assistant about an event.
    if (subject.kind !== 'mail') return;
    const ids = await window.bridge.listWorkspaces().then(list => list.map(item => item.id)).catch((): string[] => []);
    const workspaceId = ids.find(id => id === lastWorkspace()) ?? ids[0];
    if (workspaceId === undefined) return;
    // Without its server the composer still opens with the question; Settings → MCP servers says why the server is missing.
    const server = await window.bridge.getGoogleAgentServer(subject.profile).catch(() => null);
    const route = workspaceRoute(workspaceId, 'tasks');
    setMcpLaunch({ workspaceId, serverId: server?.id ?? null, about: aboutEmail(subject) });
    navigateTo(route, 'push');
    setComposerFocus({ route, workspaceId });
  }, [navigateTo]);

  // Ask about a web page as a task: the question and its pages join what stands in the composer of the last workspace used.
  const startTaskWithDraft = useCallback(async (draft: string, pages: AskedPage[]) => {
    setBrowserError(null);
    const space = await repositoryForPages(pages.map(page => page.url), lastWorkspace());
    if (typeof space === 'string') {
      setBrowserError(`${space}.`);
      return false;
    }
    // Read before the browser steps aside: a busy Mac hardly runs a page that is out of view.
    const opened = openNewTask(space.id, await askedInput(draft, pages));
    backToApp();
    return opened;
  }, [backToApp]);

  // A web page attaches to the task you can see: the top layer's, the page's, or the one the route opened when no page covers it; with none,
  // to a new task in the workspace used last. The page menu names it before anything is taken.
  const topLayer = layers.at(-1);
  const taskLayer = topLayer?.kind === 'task' ? topLayer : pageLayer;
  const shownTask = taskLayer?.kind === 'task' ? { workspaceId: taskLayer.workspaceId, taskId: taskLayer.taskId }
    : pageLayer === null && page === 'workspaces' && workspace !== null && workspaceTab === 'tasks' && initialAgentTaskId !== null
      ? { workspaceId: workspace.id, taskId: initialAgentTaskId } : null;
  const shownTaskKey = shownTask === null ? '' : `${shownTask.workspaceId}/${shownTask.taskId}`;
  // Undefined while no web page is in front, so there is nothing to attach.
  const pageAddress = browserTab !== null && /^https?:/i.test(browserTab.url) ? browserTab.url : undefined;
  const targetOfPage = useCallback((address: string) => {
    const [workspaceId, taskId] = shownTaskKey.split('/');
    return pageTarget(address, shownTaskKey === '' ? null : { workspaceId, taskId }, lastWorkspace());
  }, [shownTaskKey]);
  // A blank line in the menu until a page was asked about.
  const [attachTarget, setAttachTarget] = useState<AttachTarget | string>('\u00a0');
  const targetAsked = useRef(0);
  const findTarget = useCallback(async () => {
    const asked = ++targetAsked.current;
    if (pageAddress === undefined) return;
    const target = await targetOfPage(pageAddress);
    if (asked === targetAsked.current) setAttachTarget(target);
    if (typeof target === 'string') throw new Error(`${target}.`);
  }, [pageAddress, targetOfPage]);
  // The app beside the page can move on to another repository while the menu or the picker names one.
  useEffect(() => { void findTarget().catch(() => { /* the menu says why */ }); }, [findTarget, workspace?.id]);
  const attachPage = useCallback(async (kind: 'picture' | 'text', address: string) => {
    // Asked again: the menu may have been open while a limit or the page changed.
    const target = await targetOfPage(address);
    if (typeof target === 'string') throw new Error(`${target}.`);
    const { workspaceId, taskId } = target;
    if (taskId !== null) {
      if (kind === 'picture') {
        const taken = await window.bridge.attachPagePicture(taskId, workspaceId);
        if (taken !== null) prepareAgentInput(taskId, taken.line, taken.attachments);
      }
      else {
        const taken = await window.bridge.attachPageText(taskId, workspaceId);
        if (taken !== null) prepareAgentInput(taskId, taken.text);
      }
    }
    else {
      const taken = kind === 'picture'
        ? await window.bridge.attachPagePictureDraft().then(found => found && { text: found.line, images: found.attachments, pageIds: [] })
        : await window.bridge.attachPageTextDraft().then(found => found && { text: found.text, images: [], pageIds: found.pageId === undefined ? [] : [found.pageId] });
      if (taken === null) return;
      void openNewTask(workspaceId, taken);
    }
    // Over the app, the page steps aside so the composer shows; beside it, both stay.
    if (!besideNow.current) backToApp();
  }, [backToApp, targetOfPage]);

  const openTaskComposer = useCallback((workspaceId: string | null) => {
    const activeTasks = [...document.querySelectorAll<HTMLButtonElement>('[data-task-list="active"]')]
      .find(button => button.checkVisibility() && !button.closest('[inert]:not(.app-surfaces)'));
    if (composer(TASK_COMPOSER) || activeTasks?.getAttribute('aria-selected') === 'false') {
      document.querySelector<HTMLButtonElement>('.agt-overview [aria-label="Close task switcher"]')?.click();
      if (activeTasks?.getAttribute('aria-selected') === 'false') activeTasks.click();
      setTaskSwitcher(null);
      setComposerFocus({ route: window.location.hash });
      return;
    }
    const overview = document.querySelector<HTMLButtonElement>('.agt-overview button[aria-label="New task"]');
    if (overview && taskSwitcher === null) {
      overview.click();
      setComposerFocus({ route: workspaceId === null ? window.location.hash : workspaceRoute(workspaceId, 'tasks') });
      return;
    }
    setTaskSwitcher(null);
    closeCards(() => {
      if (workspaceId === null) { navigatePage('workspaces'); return; }
      const route = workspaceRoute(workspaceId, 'tasks');
      openPage(route);
      setComposerFocus({ route, workspaceId });
    });
  }, [navigatePage, openPage, taskSwitcher]);

  // What a page hands to a workspace's new-task box shows with the box. The list of archived tasks has none.
  useEffect(() => {
    const show = (event: Event) => {
      const workspaceId = (event as CustomEvent<string>).detail;
      const route = workspaceRoute(workspaceId, 'tasks');
      document.querySelector<HTMLButtonElement>('[data-task-list="active"][aria-selected="false"]')?.click();
      openPage(route);
      setComposerFocus({ route, workspaceId });
    };
    window.addEventListener(OPEN_NEW_TASK, show);
    return () => window.removeEventListener(OPEN_NEW_TASK, show);
  }, [openPage]);

  // Work that starts shows its box, which can belong to the very page that is covered now.
  useEffect(() => {
    const uncover = () => { setLayers([]); setPageLayer(null); };
    window.addEventListener(EPIC_START, uncover);
    return () => window.removeEventListener(EPIC_START, uncover);
  }, []);

  useEffect(() => {
    if (composerFocus === null) return;
    const focus = () => {
      // The address changes before the page does, and the page that goes away may have such a box too, as Overview has.
      if (composerFocus.workspaceId !== undefined && (workspace?.id !== composerFocus.workspaceId || workspaceTab !== 'tasks')) return;
      const input = composer(TASK_COMPOSER);
      if (window.location.hash !== composerFocus.route || !input) return;
      input.focus();
      if (document.activeElement === input) setComposerFocus(null);
    };
    const changed = () => {
      if (window.location.hash !== composerFocus.route) setComposerFocus(null);
      else focus();
    };
    focus();
    const observer = new MutationObserver(focus);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden', 'inert', 'style'] });
    window.addEventListener('hashchange', changed);
    return () => { observer.disconnect(); window.removeEventListener('hashchange', changed); };
  }, [composerFocus, workspace?.id, workspaceTab]);

  // A page the Assistant opened is where the talk goes on: its composer takes focus as it draws, until the user clicks or types.
  useEffect(() => {
    if (!pageComposerFocus) return;
    const focus = () => {
      const active = document.activeElement;
      // From nowhere, or from a composer the page left behind hidden; whatever else holds focus keeps it.
      if (active !== null && active !== document.body && !(active.matches('.agt-compose__input') && !active.checkVisibility())) return;
      const input = composer(PAGE_COMPOSER);
      input?.focus();
      input?.setSelectionRange(input.value.length, input.value.length);
    };
    const done = () => setPageComposerFocus(false);
    focus();
    const observer = new MutationObserver(focus);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden', 'inert', 'style'] });
    window.addEventListener('keydown', done, true);
    window.addEventListener('pointerdown', done, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('keydown', done, true);
      window.removeEventListener('pointerdown', done, true);
    };
  }, [pageComposerFocus]);

  // A link to a Remote server, clicked in another app, opens its settings page, which takes it, unless a page waits for its person to
  // come back from the browser; one that launched Shifting waits until the app is ready.
  const ready = status === 'ready';
  useEffect(() => {
    if (!ready) return;
    const open = () => { if (!waitsForBrowser()) navigateTo(settingsRoute('remote-server'), 'push'); };
    void window.bridge.remoteInviteWaiting?.().then(waiting => { if (waiting) open(); }).catch(() => undefined);
    return window.bridge.onRemoteInvite?.(open);
  }, [navigateTo, ready]);

  useEffect(() => window.bridge.onAppNavigation?.(shortcut => {
    if (status !== 'ready') return;
    const target = typeof shortcut === 'number' ? railPlaces(placeFlags)[shortcut - 1]?.page : shortcut;
    if (target === undefined) return;
    if (target === 'work-list') {
      toggleList();
      return;
    }
    // Native accelerators bypass dialog handlers; reference layers allow navigation, but their form dialogs do not.
    if (formOpen()) return;
    if (target === 'new-page') {
      browserAction(browserTab?.private ? window.bridge.newPrivateInAppBrowserPage() : window.bridge.newInAppBrowserPage(browserTab?.spaceId));
      return;
    }
    backToApp();
    setPaletteOpen(false);
    if (target === 'new-task' || target === 'switch-task') {
      const layer = layers.at(-1) ?? pageLayer ?? undefined;
      const workspaceId = layer ? ('workspaceId' in layer ? layer.workspaceId ?? null : null) : workspace?.id ?? null;
      if (target === 'new-task') openTaskComposer(workspaceId);
      else {
        const close = document.querySelector<HTMLButtonElement>('.agt-overview [aria-label="Close task switcher"]');
        if (close) close.click();
        else if (taskSwitcher !== null) setTaskSwitcher(null);
        else setTaskSwitcher({ workspaceId, activeTaskId: layer?.kind === 'task' ? layer.taskId : initialAgentTaskId });
      }
      return;
    }
    // As in the column, the place under a page comes back as it was left.
    if (target === page && (layers.length > 0 || pageLayer !== null) && !hashAhead()) {
      uncoverRoute();
      return;
    }
    closeCards(() => {
      setLayers([]);
      setPageLayer(null);
      setTaskSwitcher(null);
      if (target === 'shortcuts') {
        navigateTo(settingsRoute('shortcuts'), 'push');
      }
      else navigatePage(target);
    });
  }), [backToApp, browserAction, browserTab?.private, browserTab?.spaceId, initialAgentTaskId, layers, navigatePage, navigateTo, openTaskComposer, page, pageLayer, placeFlags, status, taskSwitcher, toggleList, uncoverRoute, workspace]);

  const inWorkspace = page === 'workspaces' && workspace !== null;
  // A run of reviews goes through the pull requests' own page.
  const currentPlace: AppPage | null = appCovered ? null : page === 'reviews' ? 'pulls' : page;
  const openPlace = (next: AppPage) => {
    if (appCovered) backToApp();
    // The place under a page may be the one picked, which comes back as it was left, unless the address has gone on already.
    if (next === page && visibleLayer !== undefined && !hashAhead()) {
      uncoverRoute();
      return;
    }
    closeCards(() => {
      setPageLayer(null);
      navigatePage(next);
    });
  };
  const taskAttention = useTaskAttention(status === 'ready' && inWorkspace
    ? [{ id: workspace.id, name: '', repository: `${workspace.monitoredOwner}/${workspace.monitoredRepo}` }] : []);
  const tasksWaiting = Object.values(taskAttention.activity).filter(activity => activity.pendingApproval != null).length;
  const visibleLayer = topLayer ?? pageLayer ?? undefined;
  const onScreen = page === 'calendar' && visibleLayer === undefined ? calendarScreen
    : screenRef(visibleLayer, shownHash(), inWorkspace ? `${workspace.monitoredOwner}/${workspace.monitoredRepo}` : null);
  const workScreen = visibleLayer?.kind === 'review' ? `review:${visibleLayer.reviewId}`
    : visibleLayer?.kind === 'cherry-pick' ? `cherry:${visibleLayer.executionId}`
    : visibleLayer === undefined && initialCherryPickId !== null ? `cherry:${initialCherryPickId}` : onScreen;
  const pageShown = visibleLayer !== undefined || page !== 'calendar' && workScreen !== null;
  pageNow.current = pageShown;
  const usedThings = useUsedLast({
    work: appCovered || workScreen === null ? null : { ref: workScreen, target: visibleLayer ?? null, hash: shownHash() },
    web: browserTab?.id ?? null,
    tabs: browser.tabs,
  });
  const usedLast = usedThings().find(thing => !thing.here) ?? null;
  const openUsed = (thing: UsedThing) => {
    if (thing.kind === 'page') {
      browserAction(window.bridge.selectInAppBrowserTab(thing.tab.id));
      return;
    }
    if (appCovered) backToApp();
    const { ref, target, hash } = thing.work;
    // Under the web page it is still as it was left.
    if (ref === workScreen) return;
    closeCards(() => {
      openPage(target === null ? hash : window.location.hash);
      if (target !== null) openFromWorkList(target);
    });
  };

  if (status !== 'ready') {
    if (status === 'needs-setup' && setup !== null) {
      const flow = <SetupFlow initial={setup} connected={hostingConnected} revisit={revisitSetup} onChats={chatsFirst ? () => setStatus('ready') : undefined}
        onSaved={setSetup} onConnected={() => setHostingConnected(true)} onFinish={() => {
          setRevisitSetup(false);
          void initialize();
          void availability.refresh();
        }} />;
      return revisitSetup ? flow : <CloudGate onChats={route => {
        navigateTo(route, 'replace');
        void initialize();
      }}>{flow}</CloudGate>;
    }
    if (status === 'needs-pat' && startupError === null) {
      const { title, description } = SETUP_STEPS[0];
      return <SetupShell><header><h1>{title}</h1><p>{description}</p></header><div className="setup-body"><HostingOnboarding onSaved={initialize} /></div></SetupShell>;
    }
    return (
      <div className="app-shell">
        <main className="app-content">
          {startupError !== null ? <div className="app-startup"><Failure title="Couldn’t start Shifting" why={startupError} onRetry={initialize} /></div>
            : <div className="app-startup"><LogoLoading /></div>}
        </main>
      </div>
    );
  }

  // The server and capabilities a zoomed request's workspace selects.
  const workspacePresentation = (workspaceId: string) => {
    const found = workspace?.id === workspaceId ? workspace : settingsWorkspaces.value?.find(item => item.id === workspaceId);
    return { server: found?.hostingServer, capabilities: found?.capabilities };
  };

  const openPr = (owner: string, repo: string, number?: number) => {
    if (number !== undefined) {
      zoomReference({ kind: 'pull', repo: `${owner}/${repo}`, number });
      return;
    }
    setInitialPr(undefined);
    updateWorkspace(null);
    setPage('pulls');
    window.location.hash = '#/pulls';
  };

  const openWorkspace = (workspaceId: string) => {
    window.location.hash = workspaceRoute(workspaceId);
  };

  const layersCovered = appCovered || askActive || waitingActive;
  // Only the tasks tab swaps its whole page for a route-owned task, so clicking that tab with
  // one open returns to the task list instead of doing nothing.
  const taskPageOpen = workspaceTab === 'tasks'
    && (initialAgentTaskId !== null || initialAgentReviewId !== null || sourceIssueNumber !== null);
  const selectWorkspaceTab = (next: WorkspaceTab) => {
    if (next === workspaceTab && !taskPageOpen && relatedWorkspaceId === null && !hashAhead()) return;
    setWorkspaceTab(next);
    setInitialWorkspacePrNumber(null);
    setInitialIssueNumber(null);
    setSourceIssueNumber(null);
    if (workspace) {
      window.location.hash = workspaceRoute(workspace.id, next);
    }
  };

  // One view per reference, whether it opens as a card in the stack or as the page beside the work list.
  const layerView = (layer: ZoomedReference, onClose: () => void) => <>
    {layer.kind === 'pull' && (
      <AccountPullRequestScope accountId={layer.workspaceId === undefined ? layer.accountId : undefined}>
      <PullsScreen
        initialPr={layer}
        initialReviewId={layer.reviewId}
        repositoryScope={layer.workspaceId === undefined
          ? undefined
          : { workspaceId: layer.workspaceId, repository: layer.repo, ...workspacePresentation(layer.workspaceId) }}
        browserOpen={appCovered}
        onClose={onClose}
      />
      </AccountPullRequestScope>
    )}
    {layer.kind === 'issue' && (
      <PullRequestWorkspaceProvider workspaceId={layer.workspaceId} repository={layer.repo}
        server={workspacePresentation(layer.workspaceId).server}>
      <WorkspaceIssuesScreen
        workspaceId={layer.workspaceId}
        repository={layer.repo}
        initialIssueNumber={layer.number}
        openOnWork={layer.work}
        onClose={onClose}
      />
      </PullRequestWorkspaceProvider>
    )}
    {(layer.kind === 'work' || layer.kind === 'task' || layer.kind === 'review' || layer.kind === 'cherry-pick') && <WorkspaceItemLayer target={layer} onClose={onClose} />}
    {layer.kind === 'jira' && <JiraTicketLayer key={layer.browserNotes?.replyId} location={layer} openOnWork={layer.work} start={layer.start} draft={layer.draft} replaces={layer.replaces} send={layer.send}
      browserNotes={layer.browserNotes} onClose={onClose} />}
  </>;

  return (
    <FocusBreakProvider>
    <div ref={shell} className={`browser-workspace${browserOpen ? ' is-browsing' : ''}${besideShown ? ' is-beside' : ''}${listHidden ? ' is-banded' : ''}${chatsOnly && !inSettings ? ' is-chats-only' : ''}${windowState.fullScreen ? ' is-full-screen' : ''}${windowState.focused ? '' : ' is-inactive'}`} style={{
      '--browser-rail-width': inSettings ? '0px' : `${RAIL_WIDTH}px`,
      '--page-beside-width': `${besideShown ? pageBesideWidth : 0}px`,
      '--work-list-width': listHidden ? '0px' : `${workListWidth}px`,
    } as CSSProperties}>
      {!inSettings && <BrowserRail state={railBrowser} groups={browserGroups} onOpenGroup={openGroup}
        onGroupBeside={groupId => { setBeside(true); saveBeside(true); openGroup(groupId); }} onGroupError={setBrowserError}
        peek={railPeek} onPeek={setRailPeek} error={browserError} last={usedLast} onOpenLast={openUsed}
        places={<RailPlaces current={currentPlace} onNavigate={openPlace} {...placeFlags} />}
        tools={<RailTools current={currentPlace} onNavigate={openPlace} githubConnected={githubConnected} chatsOnly={chatsOnly} />}
        onNewPage={space => browserAction(window.bridge.newInAppBrowserPage(space))}
        onClosePrivate={() => browserAction(window.bridge.closePrivateInAppBrowserPages())}
        onSelect={id => browserAction(window.bridge.selectInAppBrowserTab(id))}
        onPageMenu={id => browserAction(window.bridge.showInAppTabMenu(id))}
        onClose={id => browserAction(window.bridge.closeInAppBrowserTab(id))}
        onRename={(id, name) => browserAction(window.bridge.renameInAppBrowserTab(id, name))}
        onMove={(id, before, pinned) => browserAction(window.bridge.moveInAppBrowserTab(id, before, pinned))}
        onMoveToGroup={(id, groupId) => browserAction(window.bridge.movePageToGroup(id, groupId))}
        onMute={(id, muted) => browserAction(window.bridge.muteInAppBrowserTab(id, muted))} />}
      <div className="app-surfaces">
      {windowState.focused && !layersCovered && !paletteOpen && !starredOpen && taskSwitcher === null &&
        <TaskResultReader layer={visibleLayer} />}
    <PageView.Provider value={layerView}>
    <LayerCovered.Provider value={layersCovered || layers.length > 0}>
    <div className="app-shell">
        {/* A web page over the app sits beside the work list; a row picked there brings the app back first. */}
        <div style={{ display: 'contents' }} inert={listHidden} onClickCapture={event => {
          if (appCovered && (event.target as Element).closest('.app-sidebar__item, .app-sidebar__picker .slate-menu__item, .slate-witem-main, .slate-wchip')) backToApp();
        }}><Activity mode={listHidden ? 'hidden' : 'visible'}><AppSidebar
          width={workListWidth}
          settings={settingsPage === null ? undefined : {
            section: settingsPage,
            github: githubConnected,
            workspaces: settingsWorkspaces.value ?? [],
            workspaceId: settingsWorkspace?.id ?? null,
            onSection: goToSettings,
            // A workspace's own page follows its address, which may have to ask first.
            onWorkspace: id => { if (isWorkspaceSection(settingsPage)) goToSettings(settingsPage, id); else setSettingsWorkspaceId(id); },
            onExit: () => { window.location.hash = '#/home'; },
          }}
          workspace={inWorkspace ? workspace : null}
          run={page === 'reviews' ? setRunColumn : undefined}
          shown={ahead ?? workScreen}
          onOpenRecent={row => { if (appCovered) backToApp(); return openRecentRow(row, true); }}
        /></Activity></div>
        <LayerCovered.Provider value={layersCovered || visibleLayer !== undefined}>
        <PageInView.Provider value={!appCovered && visibleLayer === undefined}>
        <main className="app-content" inert={appCovered || visibleLayer !== undefined}>
          {page === 'work' && <WorkPage github={githubConnected} />}
          {githubConnected && page !== 'home' && page !== 'work' && <MyWorkWatch />}
          {githubConnected && page === 'home' && (
            <HomePage
              assistantChat={assistantAvailable}
              notices={noticesRead ? notices : null}
              onSelectRepo={openPr}
            />
          )}
          {page === 'work-items' && <WorkItemsPage workspace={null} />}
          <RecentPage active={page === 'recent'} onOpenRow={row => orSay(openRecentRow(row))} />
          {page === 'calendar' && <CalendarPage assistantOn={assistantAvailable} />}
          {page === 'gmail' && <GmailScreen askAbout={askAboutGoogle} askBlocked={googleWorkspaceIds?.length === 0 ? 'Add a workspace first' : undefined} />}
          {page === 'teams' && <TeamsPage />}
          {page === 'chats' && <ChatsPage onSetUp={chatsOnly ? () => setStatus('needs-setup') : undefined} />}
          {page === 'assistant' && <AssistantPage notices={notices} chatEnabled={assistantAvailable} />}
          {page === 'reviews' && <ReviewRun notices={notices} prepares={assistantEnabled && availability.review} column={runColumn} onOpen={openRoute} />}
          {page === 'pulls' && (
            <PullsScreen
              initialPr={initialPr}
              browserOpen={appCovered}
              onSelectPullRequest={selectGlobalPullRequest}
            />
          )}
          {page === 'workspaces' && workspace === null && (unread === null
            ? <WorkspacesPage defaultProvider={githubConnected ? 'GITHUB' : 'GITLAB'} onOpen={openWorkspace} />
            : <div className="ws-frame">
              <header className="ws-bar" />
              <div className="ws-frame__body">{unread.error === null ? <Loading className="p-6">Loading workspace…</Loading>
                : <Failure title="Couldn’t load this workspace" why={unread.error} onRetry={() => readWorkspace(unread.id)}>
                  <Button type="button" variant="ghost" size="sm" onClick={() => openPlace('workspaces')}>All workspaces</Button>
                </Failure>}</div>
            </div>
          )}
          {inWorkspace && workspace !== null && (
            <div className="ws-frame">
            <WorkspaceBar workspace={workspace} tab={workspaceTab} relatedWorkspaceId={relatedWorkspaceId} tasksWaiting={tasksWaiting}
              onSelectTab={selectWorkspaceTab} />
            <div className="ws-frame__body">
            <WorkspaceShell
              key={workspace.id}
              workspace={workspace}
              taskAttention={taskAttention}
              tab={workspaceTab}
              relatedWorkspaceId={relatedWorkspaceId}
              onSelectTab={selectWorkspaceTab}
              onWorkspaceChanged={updateWorkspace}
              initialPullRequestNumber={initialWorkspacePrNumber}
              initialIssueNumber={initialIssueNumber}
              sourceIssueNumber={sourceIssueNumber}
              initialAgentTaskId={initialAgentTaskId}
              initialAgentReviewId={initialAgentReviewId}
              initialCherryPickId={initialCherryPickId}
              mcpServerId={mcpLaunch?.workspaceId === workspace.id ? mcpLaunch.serverId ?? undefined : undefined}
              mcpAbout={mcpLaunch?.workspaceId === workspace.id ? mcpLaunch.about : undefined}
              onMcpLaunchTaken={takeMcpLaunch}
              browserOpen={appCovered}
              onSelectPullRequest={selectWorkspacePullRequest}
              onSelectAgentTask={selectAgentTask}
              onSelectIssue={selectWorkspaceIssue}
            />
            </div>
            </div>
          )}
          {settingsPage !== null && (
          <SettingsWindow
            section={settingsPage}
            workspace={settingsWorkspace} workspaces={settingsWorkspaces}
            onWorkspacesChanged={() => { knownWorkspaces.current.clear(); return settingsWorkspaces.read(); }}
          />
        )}
      </main>
      </PageInView.Provider>
      </LayerCovered.Provider>
      <ZoomAsPage.Provider value>
        {/* In an order that never changes: a page that moves in the document loses its scroll. */}
        {keptPages.map(page => ({ page, key: layerKey(page) })).sort((one, other) => one.key < other.key ? -1 : 1).map(({ page, key }) =>
          <KeptPage key={key} shown={page === pageLayer}>
            <div style={{ display: 'contents' }} inert={appCovered || layers.length > 0}>{layerView(page, closePage)}</div>
          </KeptPage>)}
      </ZoomAsPage.Provider>
    </div>
    </LayerCovered.Provider>
      <ZoomLayers layers={layers} covered={layersCovered} behind={appCovered}>{layer => layerView(layer, () => closeLayer(layerKey(layer)))}</ZoomLayers>
      </PageView.Provider>
      {starredOpen && starred !== null && status === 'ready' && (
        <StarredBox key={starredPending === null ? 'starred' : starKey(starredPending.target)} list={starred} pending={starredPending} onOpen={openStarred}
          onClose={() => { setStarredOpen(false); setStarredPending(null); }} />
      )}
      {paletteOpen && (
        <RecentPalette
          tabs={browser.tabs}
          places={railPlaces(placeFlags)}
          onOpenPlace={({ to }) => {
            setPaletteOpen(false);
            if ('page' in to) { openPlace(to.page); return; }
            if (appCovered) backToApp();
            openPage(to.hash);
          }}
          onClose={() => setPaletteOpen(false)}
          onOpenRow={row => { if (appCovered) backToApp(); orSay(openRecentRow(row)); }}
          onOpenPage={openFoundPage}
          onOpenWordHit={hit => { if (appCovered) backToApp(); openRecentWordHit(hit); }}
        />
      )}
      <UsedLast things={() => formOpen() ? null : usedThings()} onOpen={openUsed} onNone={() => setPaletteOpen(true)} onShown={setUsedShown} />
      {!appCovered && <FindBar />}
      {taskSwitcher !== null && !appCovered && <TaskOverview workspaceId={taskSwitcher.workspaceId} activeTaskId={taskSwitcher.activeTaskId}
        onOpenTask={(taskId, workspaceId) => { setTaskSwitcher(null); openPage(workspaceAgentTaskRoute(workspaceId, taskId)); }}
        onNewTask={() => openTaskComposer(taskSwitcher.workspaceId)} onDismiss={() => setTaskSwitcher(null)} />}
      </div>
      {status === 'ready' && !inSettings && !chatsOnly && (
        <div className="ask-dock">
          <AskBar chatEnabled={assistantAvailable} onScreen={onScreen} notices={notices} onLeaveWebPage={backToApp} onPage={openPage}
            workspaceId={visibleLayer && 'workspaceId' in visibleLayer ? visibleLayer.workspaceId : inWorkspace ? workspace.id : undefined}
            reviewId={visibleLayer?.kind === 'review' ? visibleLayer.reviewId : undefined}
            onOpened={() => setPageComposerFocus(true)} onActive={setAskActive} />
          <WaitingTasks notices={notices} onHome={page === 'home' && visibleLayer === undefined && !appCovered} onActive={setWaitingActive} />
        </div>
      )}
      <WorkListEdge width={workListWidth} hidden={listHidden} onWidth={setWorkListWidth} onHide={hide => { if (hide !== listHidden) toggleList(); }} />
      {besideShown && <BesideEdge width={pageBesideWidth} room={room} onWidth={setWantedBesideWidth} />}
      <LeaveGroup groups={browserGroups} shown={tabGroup?.space.id ?? null} onBack={openGroup} onError={setBrowserError} />
      {browserTab && <AskTicket value={askTicket(browserTab, jiraConnections)}>
        <InAppBrowser tab={browserTab} overPage={pageShown} group={tabGroup} tabs={browser.tabs} spaces={browserSpaces} railPeek={railPeek && !inSettings} beside={besideShown}
          besideFits={besideFits(room)} onBeside={putBeside}
          error={browserError} onError={setBrowserError} onBack={backToApp}
          backTo={visibleLayer === undefined ? placeLabel(page, placeFlags) : PAGE_NAMES[visibleLayer.kind]} searching={paletteOpen || usedShown} groups={browserGroups} onOpenGroup={openGroup}
          onOpenWork={row => { if (appCovered) backToApp(); orSay(openRecentRow(row)); }}
          assistantOn={assistantEnabled} onStartTask={startTaskWithDraft}
          attachTo={typeof attachTarget === 'string' ? null : attachTarget.name} attachBlocked={typeof attachTarget === 'string' ? attachTarget : undefined}
          onFindTarget={findTarget} onAttach={attachPage} />
      </AskTicket>}
      {/* After the web page: Electron takes window drag areas in page order, not by what is drawn on top, so the page's toolbar, a drag
          area under the row, would turn clicks on the row's buttons into window drags. */}
      <WindowBar fullScreen={windowState.fullScreen} settings={inSettings} folded={listHidden} onToggleWorkList={chatsOnly && !inSettings ? undefined : toggleList} canGoBack={canGoBack} canGoForward={canGoForward}
        onBack={() => step(-1, appCovered)} onForward={() => step(1, appCovered)} />
      <Said />
      <TicketNotes />
      <HoldToasts onPage={route => { if (appCovered) backToApp(); openPage(route); }} />
      {groupNotice && <Toast key={groupNotice.id} text={groupNotice.text} actionLabel="Show"
        onUndo={() => { setGroupNotice(null); openGroup(groupNotice.id); }} onDismiss={() => setGroupNotice(null)} />}
    </div>
    </FocusBreakProvider>
  );
}

/** Whether a form or a box stands over the page, which a key that leaves the page must not close. */
const formOpen = () => [...document.querySelectorAll('dialog[open], [aria-modal="true"]:not([data-navigation-layer])')].some(dialog => dialog.checkVisibility());

const GROUP_LEAVE_KEY = 'shifting.group-leave-told';

function groupLeaveTold(): boolean {
  try { return localStorage.getItem(GROUP_LEAVE_KEY) === '1'; }
  catch { return true; }
}

function tellGroupLeave(): void {
  try { localStorage.setItem(GROUP_LEAVE_KEY, '1'); }
  catch { /* said again next time */ }
}
