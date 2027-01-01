'use strict';

const crypto = require('crypto');

const DEFAULT_REPO = '291469592l-dot/cindyNormalproblem';
const SUBJECT_LABELS = {
  physics: '物理',
  core: '数学 Core',
  m2: 'M2',
  other: '其他',
};

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a || '')).digest();
  const hb = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function cleanSingleLine(val, maxLen) {
  return String(val || '').replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen);
}

function safeOriginUrl(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return u.toString().slice(0, 300);
    }
  } catch (_) {}
  return '';
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const token = (process.env.GITHUB_TOKEN || '').trim();
  if (!token) {
    return res.status(503).json({
      ok: false,
      configured: false,
      error: '尚未在 Vercel 配置 GITHUB_TOKEN 环境变量',
    });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch (_) {
      return res.status(400).json({ ok: false, error: '请求格式不正确' });
    }
  }
  if (!body || typeof body !== 'object') {
    return res.status(400).json({ ok: false, error: '请求内容为空' });
  }

  // Honeypot anti-bot field
  if (body.website && String(body.website).trim() !== '') {
    return res.status(200).json({ ok: true });
  }

  // Optional passcode check
  const requiredPasscode = process.env.ASK_PASSCODE;
  if (requiredPasscode) {
    const provided = String(body.passcode || req.headers['x-ask-passcode'] || '').trim();
    if (!provided || !safeEqual(provided, requiredPasscode)) {
      return res.status(401).json({
        ok: false,
        needPasscode: true,
        error: provided ? '提问口令不正确' : '请输入提问口令',
      });
    }
  }

  const content = String(body.content || '').trim();
  if (content.length < 2) {
    return res.status(400).json({ ok: false, error: '问题内容太短啦，再多写几个字' });
  }
  if (content.length > 1000) {
    return res.status(400).json({ ok: false, error: '问题内容请控制在 1000 字以内' });
  }

  const subject = Object.prototype.hasOwnProperty.call(SUBJECT_LABELS, body.subject)
    ? body.subject
    : 'other';
  const subjectLabel = SUBJECT_LABELS[subject];
  const problemTitle = cleanSingleLine(body.problemTitle, 80);
  const pageUrl = safeOriginUrl(body.pageUrl);

  const snippet = cleanSingleLine(content, 28);
  const titlePrefix = problemTitle ? `[${subjectLabel}] ${problemTitle}：` : `[${subjectLabel}] `;
  const issueTitle = `${titlePrefix}${snippet}${content.length > 28 ? '…' : ''}`;

  const metaLines = [`**学科**：${subjectLabel}`];
  if (problemTitle) metaLines.push(`**相关题目**：${problemTitle}`);
  if (pageUrl) metaLines.push(`**来源页面**：${pageUrl}`);

  const issueBody = [
    metaLines.join('\n'),
    '',
    '---',
    '',
    content,
    '',
    '---',
    '<sub>来自「Cindy 的日常问题库」· 直接回复评论会同步显示到页面下方，关闭 Issue 即标记为「已解决」。</sub>',
  ].join('\n');

  const repo = (process.env.GITHUB_REPO || DEFAULT_REPO).trim();
  const labels = ['question', subjectLabel];

  try {
    const ghRes = await fetch(`https://api.github.com/repos/${repo}/issues`, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'cindy-normal-problem-app',
      },
      body: JSON.stringify({
        title: issueTitle,
        body: issueBody,
        labels,
      }),
    });

    if (!ghRes.ok) {
      const errData = await ghRes.json().catch(() => ({}));
      const ghMsg = errData.message || '';
      let msg;
      if (ghRes.status === 401) {
        msg = `GitHub 拒绝认证 (401)：${ghMsg || 'Token 无效或已过期'}`;
      } else if (ghRes.status === 403) {
        msg = `GitHub 拒绝写入 (403)：${ghMsg || 'Token 缺少权限'}`;
      } else {
        msg = `GitHub 错误 (${ghRes.status})：${ghMsg || '提交失败'}`;
      }
      return res.status(502).json({
        ok: false,
        ghStatus: ghRes.status,
        ghMessage: ghMsg,
        error: msg,
      });
    }

    const issue = await ghRes.json();
    return res.status(201).json({
      ok: true,
      question: {
        number: issue.number,
        title: issue.title,
        subject,
        subjectLabel,
        problemTitle,
        content,
        status: 'open',
        createdAt: issue.created_at,
        url: issue.html_url,
        replies: [],
      },
    });
  } catch (_) {
    return res.status(502).json({ ok: false, error: '网络波动，暂时连不上 GitHub' });
  }
};
