'use strict';

const crypto = require('crypto');

const DEFAULT_REPO = '291469592l-dot/cindyNormalproblem';
const IMAGE_BRANCH = 'question-images';
const MAX_IMAGES = 3;
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024; // 1.5 MB decoded per image

const SUBJECT_LABELS = {
  physics: '物理',
  core: '数学 Core',
  m2: 'M2',
  other: '其他',
};

const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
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

function ghHeaders(token) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'cindy-normal-problem-app',
  };
}

function parseDataUrl(item) {
  const raw = typeof item === 'string' ? item : (item && item.dataUrl);
  if (typeof raw !== 'string') return null;
  const m = raw.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!m) return null;
  const mime = m[1].toLowerCase();
  const ext = MIME_TO_EXT[mime];
  if (!ext) return null;
  const b64 = m[2].replace(/\s+/g, '');
  const approxBytes = Math.floor((b64.length * 3) / 4);
  if (approxBytes <= 0 || approxBytes > MAX_IMAGE_BYTES) return { error: '单张图片压缩后超过 1.5 MB，请换一张小一点的图' };
  return { ext, b64 };
}

async function ensureImageBranch(repo, headers) {
  const checkRes = await fetch(`https://api.github.com/repos/${repo}/git/ref/heads/${IMAGE_BRANCH}`, {
    headers,
  });
  if (checkRes.ok) return { ok: true };
  if (checkRes.status !== 404) {
    const err = await checkRes.json().catch(() => ({}));
    return { ok: false, status: checkRes.status, message: err.message || '检查图片分支失败' };
  }

  // Create branch from default branch (main) SHA so we never pollute main or trigger Vercel deploys
  const mainRes = await fetch(`https://api.github.com/repos/${repo}/git/ref/heads/main`, {
    headers,
  });
  if (!mainRes.ok) {
    const err = await mainRes.json().catch(() => ({}));
    return { ok: false, status: mainRes.status, message: err.message || '读取 main 分支失败' };
  }
  const mainRef = await mainRes.json();
  const sha = mainRef && mainRef.object && mainRef.object.sha;
  if (!sha) return { ok: false, status: 500, message: '无法获取 main 分支 SHA' };

  const createRes = await fetch(`https://api.github.com/repos/${repo}/git/refs`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      ref: `refs/heads/${IMAGE_BRANCH}`,
      sha,
    }),
  });
  if (createRes.ok || createRes.status === 422) {
    // 422 = branch created concurrently by another request
    return { ok: true };
  }
  const err = await createRes.json().catch(() => ({}));
  return { ok: false, status: createRes.status, message: err.message || '创建图片分支失败' };
}

async function uploadImageToGitHub(repo, headers, parsed, idx) {
  const now = new Date();
  const ym = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const rand = crypto.randomBytes(4).toString('hex');
  const filePath = `uploads/${ym}/${Date.now()}-${idx + 1}-${rand}.${parsed.ext}`;

  const upRes = await fetch(`https://api.github.com/repos/${repo}/contents/${filePath}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      message: `Upload question image ${idx + 1}`,
      content: parsed.b64,
      branch: IMAGE_BRANCH,
    }),
  });

  if (!upRes.ok) {
    const err = await upRes.json().catch(() => ({}));
    return { ok: false, status: upRes.status, message: err.message || '图片上传失败' };
  }

  return {
    ok: true,
    url: `https://raw.githubusercontent.com/${repo}/${IMAGE_BRANCH}/${filePath}`,
  };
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

  const rawImages = Array.isArray(body.images) ? body.images.slice(0, MAX_IMAGES) : [];
  const parsedImages = [];
  for (const img of rawImages) {
    const p = parseDataUrl(img);
    if (!p) {
      return res.status(400).json({ ok: false, error: '只支持 JPG / PNG / WebP 格式图片' });
    }
    if (p.error) {
      return res.status(400).json({ ok: false, error: p.error });
    }
    parsedImages.push(p);
  }

  const rawContent = String(body.content || '').trim();
  if (rawContent.length > 1000) {
    return res.status(400).json({ ok: false, error: '问题内容请控制在 1000 字以内' });
  }
  if (rawContent.length < 2 && parsedImages.length === 0) {
    return res.status(400).json({ ok: false, error: '请写点问题内容，或至少上传 1 张图片' });
  }

  const content = rawContent || '（图片提问）';
  const subject = Object.prototype.hasOwnProperty.call(SUBJECT_LABELS, body.subject)
    ? body.subject
    : 'other';
  const subjectLabel = SUBJECT_LABELS[subject];
  const problemTitle = cleanSingleLine(body.problemTitle, 80);
  const pageUrl = safeOriginUrl(body.pageUrl);
  const repo = (process.env.GITHUB_REPO || DEFAULT_REPO).trim();
  const headers = ghHeaders(token);

  try {
    // Upload images first (if any) to dedicated question-images branch
    const imageUrls = [];
    if (parsedImages.length > 0) {
      const br = await ensureImageBranch(repo, headers);
      if (!br.ok) {
        const msg = br.status === 403 || br.status === 401
          ? `图片上传被拒绝 (${br.status})：请在 GitHub Token 权限里把 Contents 设为 Read and write`
          : `图片分支准备失败 (${br.status})：${br.message}`;
        return res.status(502).json({ ok: false, ghStatus: br.status, error: msg });
      }

      for (let i = 0; i < parsedImages.length; i++) {
        const up = await uploadImageToGitHub(repo, headers, parsedImages[i], i);
        if (!up.ok) {
          const msg = up.status === 403 || up.status === 401
            ? `图片上传被拒绝 (${up.status})：请在 GitHub Token 权限里把 Contents 设为 Read and write`
            : `第 ${i + 1} 张图片上传失败 (${up.status})：${up.message}`;
          return res.status(502).json({ ok: false, ghStatus: up.status, error: msg });
        }
        imageUrls.push(up.url);
      }
    }

    const snippet = cleanSingleLine(content, 28);
    const titlePrefix = problemTitle ? `[${subjectLabel}] ${problemTitle}：` : `[${subjectLabel}] `;
    const imgTag = imageUrls.length > 0 && rawContent.length > 0 ? ' [含图]' : '';
    const issueTitle = `${titlePrefix}${snippet}${content.length > 28 ? '…' : ''}${imgTag}`;

    const metaLines = [`**学科**：${subjectLabel}`];
    if (problemTitle) metaLines.push(`**相关题目**：${problemTitle}`);
    if (pageUrl) metaLines.push(`**来源页面**：${pageUrl}`);

    const bodySections = [
      metaLines.join('\n'),
      '',
      '---',
      '',
      rawContent || '（见下方附图）',
    ];

    if (imageUrls.length > 0) {
      bodySections.push('');
      imageUrls.forEach((url, idx) => {
        bodySections.push(`![图片${idx + 1}](${url})`);
      });
    }

    bodySections.push(
      '',
      '---',
      '<sub>来自「Cindy 的日常问题库」· 直接回复评论会同步显示到页面下方，关闭 Issue 即标记为「已解决」。</sub>'
    );

    const ghRes = await fetch(`https://api.github.com/repos/${repo}/issues`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: issueTitle,
        body: bodySections.join('\n'),
        labels: ['question', subjectLabel],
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
        content: rawContent,
        images: imageUrls,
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
