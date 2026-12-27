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
import { Failure } from '@shifting/ui/slate';
import { useEffect, useState, type ReactNode } from 'react';
import type { HostingConnectionDto, UserProfileDto } from '../types';
import YearInCodeHeatmap, { UNREAD } from '../YearInCodeHeatmap';
import { getCached, setCached } from '../dataCache';
import { countLevel, useStoredRead, yearWeeks } from './calendar';
import HeatmapGrid from './HeatmapGrid';

const PROFILE_KEY = 'circles:contribution:profile';
const GITLAB_CACHE_TTL_MS = 8 * 60 * 60 * 1000;

/**
 * One account's contributions over the last year, after the numbers of its circles: GitHub's calendar on the account of the signed-in GitHub
 * login, GitLab's on each GitLab account. An account with nothing to show draws nothing.
 */
export default function ContributionCard({ provider, accountId, login }: { provider: 'GITHUB' | 'GITLAB'; accountId: number; login: string }) {
  const [profile, setProfile] = useState<UserProfileDto | null>(() => getCached<UserProfileDto>(PROFILE_KEY) ?? null);
  const [gitlab, setGitlab] = useState<HostingConnectionDto | null>(null);

  useEffect(() => {
    let active = true;
    // A failed read draws no card; contributions are a quiet extra on the page.
    if (provider === 'GITHUB') {
      void Promise.resolve().then(() => window.bridge.getUserProfile()).then(value => {
        setCached(PROFILE_KEY, value);
        if (active) setProfile(value);
      }, () => undefined);
    }
    else {
      void Promise.resolve().then(() => window.bridge.listHostingAccounts()).then(accounts => {
        if (active) setGitlab(accounts.find(account => account.instance.provider === 'GITLAB' && account.connected && account.account.id === accountId) ?? null);
      }, () => undefined);
    }
    return () => { active = false; };
  }, [provider, accountId]);

  if (provider === 'GITHUB') return profile !== null && profile.login.toLowerCase() === login.toLowerCase() ? <Year><YearInCodeHeatmap login={profile.login} /></Year> : null;
  return gitlab === null ? null : <Year><GitLabYear id={gitlab.account.id} /></Year>;
}

function Year({ children }: { children: ReactNode }) {
  return <section className="cir-year" aria-label="Your year">
    <div className="cir-heading"><h2>Your year</h2></div>
    <div className="home-card home-contrib">{children}</div>
  </section>;
}

function GitLabYear({ id }: { id: number }) {
  const { data, unread, again } = useStoredRead(`home:gitlab-contributions:${id}`, GITLAB_CACHE_TTL_MS, () => window.bridge.getHostingContributions(id));
  if (!data) return unread !== null ? <Failure line title={UNREAD} why={unread} onRetry={again} /> : <div className="home-heatmap home-heatmap--loading" aria-hidden="true" />;
  return <HeatmapGrid weeks={yearWeeks(data.days, countLevel)} tone="gitlab" total={Object.values(data.days).reduce((sum, count) => sum + count, 0)} />;
}
