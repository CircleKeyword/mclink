#!/usr/bin/env node
// 把 CI 诊断日志贴成一个公开可见的 issue，方便在没有仓库读权限的环境里直接看失败原因。
// 用法: node ci-report.mjs <诊断文件> <owner/repo> <run_id> <job> <eb_outcome>

import { readFileSync } from 'node:fs';

const [file, repo, runId, job, outcome] = process.argv.slice(2);
const token = process.env.GH_TOKEN;

if (!file || !repo || !token) {
  console.error('缺少参数或 GH_TOKEN');
  process.exit(1);
}

let body;
try {
  body = readFileSync(file, 'utf8');
} catch (error) {
  body = `读取诊断文件失败: ${error.message}`;
}

const tail = body.slice(-60000);
const indented = tail
  .split('\n')
  .map((line) => `    ${line}`)
  .join('\n');

const issueBody = [
  `**run** ${runId} · **job** ${job} · **outcome** ${outcome ?? 'unknown'}`,
  `https://github.com/${repo}/actions/runs/${runId}`,
  '',
  indented,
].join('\n');

const response = await fetch(`https://api.github.com/repos/${repo}/issues`, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
    'User-Agent': 'mclink-ci',
  },
  body: JSON.stringify({
    title: `[ci-log] ${job} · run ${runId}`,
    body: issueBody,
    labels: ['ci-log'],
  }),
});

if (response.ok) {
  const data = await response.json();
  console.log(`已创建 issue #${data.number}: ${data.html_url}`);
} else {
  const text = await response.text();
  console.error(`创建 issue 失败 ${response.status}: ${text.slice(0, 500)}`);
  process.exit(1);
}
