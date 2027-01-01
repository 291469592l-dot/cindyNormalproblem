'use strict';

const DEFAULT_REPO = '291469592l-dot/cindyNormalproblem';

const LABEL_TO_SUBJECT = {
  '物理': { key: 'physics', label: '物理' },
  '数学 Core': { key: 'core', label: '数学 Core' },
  M2: { key: 'm2', label: 'M2' },
  '其他': { key: 'other', label: '其他' },
};

function extractImages(text) {
  const images = [];
  const imgRegex = /!\[[^\]]*\]\((https:\/\/[^)\s]+)\)/g;
  const cleaned = text.replace(imgRegex, (_, url) => {
    images.push(url);
    return '';
  }).trim();
  return { cleaned, images };
}

function parseIssueBody(rawBody) {
  const text = String(rawBody || '').replace(/\r\n/g, '\n');
  const subjectMatch = text.match(/^\*\*学科\*\*：(.+)$/m);
  const problemMatch = text.match(/^\*\*相关题目\*\*：(.+)$/m);
  const parts = text.split(/\n---\n/);

  let rawContent = text.trim();
  if (parts.length >= 3) {
    rawContent = parts.slice(1, parts.length - 1).join('\n---\n').trim();
  } else if (parts.length === 2) {
    rawContent = parts[1].replace(/<sub>[\s\S]*?<\/sub>/gi, '').trim();
  }

  const { cleaned, images } = extractImages(rawContent);
  const content = cleaned === '（见下方附图）' ? '' : cleaned;

  return {
    subjectText: subjectMatch ? subjectMatch[1].trim() : '',
    problemTitle: problemMatch ? problemMatch[1].trim() : '',
    content,
    images,
  };
}

function resolveSubject(labels, subjectText) {
  if (subjectText && LABEL_TO_SUBJECT[subjectText]) {
    return LABEL_TO_SUBJECT[subjectText];
  }
  for (const lb of labels || []) {
    const name = typeof lb === 'string' ? lb : lb.name;
    if (name && LABEL_TO_SUBJECT[name]) return LABEL_TO_SUBJECT[name];
  }
  return { key: 'other', label: '其他' };
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const repo = (process.env.GITHUB_REPO || DEFAULT_REPO).trim();
  const token = (process.env.GITHUB_TOKEN || '').trim();
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'cindy-normal-problem-app',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const listUrl = `https://api.github.com/repos/${repo}/issues?state=all&labels=question&per_page=30&sort=created&direction=desc`;
    const listRes = await fetch(listUrl, { headers });
    if (!listRes.ok) {
      return res.status(502).json({
        ok: false,
        configured: Boolean(token),
        passcodeRequired: Boolean(process.env.ASK_PASSCODE),
        error: listRes.status === 403 ? 'GitHub 请求过于频繁，请稍后刷新' : '读取问题列表失败',
      });
    }

    const rawIssues = await listRes.json();
    const issues = (Array.isArray(rawIssues) ? rawIssues : []).filter(it => !it.pull_request);

    const questions = await Promise.all(
      issues.map(async issue => {
        const parsed = parseIssueBody(issue.body);
        const subj = resolveSubject(issue.labels, parsed.subjectText);

        let replies = [];
        if (issue.comments > 0 && issue.comments_url) {
          try {
            const cRes = await fetch(`${issue.comments_url}?per_page=20`, { headers });
            if (cRes.ok) {
              const rawComments = await cRes.json();
              replies = (Array.isArray(rawComments) ? rawComments : []).map(c => {
                const ex = extractImages(String(c.body || '').trim());
                return {
                  id: c.id,
                  author: (c.user && c.user.login) || '老师',
                  body: ex.cleaned,
                  images: ex.images,
                  createdAt: c.created_at,
                };
              });
            }
          } catch (_) {
            replies = [];
          }
        }

        return {
          number: issue.number,
          title: issue.title,
          subject: subj.key,
          subjectLabel: subj.label,
          problemTitle: parsed.problemTitle,
          content: parsed.content || (parsed.images.length > 0 ? '' : issue.title),
          images: parsed.images,
          status: issue.state === 'closed' ? 'solved' : 'open',
          createdAt: issue.created_at,
          closedAt: issue.closed_at,
          url: issue.html_url,
          replies,
        };
      })
    );

    return res.status(200).json({
      ok: true,
      configured: Boolean(token),
      passcodeRequired: Boolean(process.env.ASK_PASSCODE),
      questions,
    });
  } catch (_) {
    return res.status(502).json({
      ok: false,
      configured: Boolean(token),
      passcodeRequired: Boolean(process.env.ASK_PASSCODE),
      error: '网络波动，暂时连不上 GitHub',
    });
  }
};
