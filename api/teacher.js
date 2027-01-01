'use strict';

const crypto = require('crypto');

const DEFAULT_REPO = '291469592l-dot/cindyNormalproblem';
const IMAGE_BRANCH = 'question-images';
const MAX_IMAGES = 3;
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;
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
  const ext = MIME_TO_EXT[m[1].toLowerCase()];
  if (!ext) return null;
  const b64 = m[2].replace(/\s+/g, '');
  const approxBytes = Math.floor((b64.length * 3) / 4);
  if (approxBytes <= 0 || approxBytes > MAX_IMAGE_BYTES) {
    return { error: '单张图片压缩后超过 1.5 MB' };
  }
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

  const mainRes = await fetch(`https://api.github.com/repos/${repo}/git/ref/heads/main`, { headers });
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
    body: JSON.stringify({ ref: `refs/heads/${IMAGE_BRANCH}`, sha }),
  });
  if (createRes.ok || createRes.status === 422) return { ok: true };
  const err = await createRes.json().catch(() => ({}));
  return { ok: false, status: createRes.status, message: err.message || '创建图片分支失败' };
}

async function uploadImageToGitHub(repo, headers, parsed, idx) {
  const now = new Date();
  const ym = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const rand = crypto.randomBytes(4).toString('hex');
  const filePath = `uploads/${ym}/reply-${Date.now()}-${idx + 1}-${rand}.${parsed.ext}`;

  const upRes = await fetch(`https://api.github.com/repos/${repo}/contents/${filePath}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      message: `Upload teacher reply image ${idx + 1}`,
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

  const teacherKey = (process.env.TEACHER_KEY || '').trim();
  if (!teacherKey) {
    return res.status(503).json({
      ok: false,
      configured: false,
      error: '尚未在 Vercel 配置 TEACHER_KEY 环境变量',
    });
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

  const provided = String(body.teacherKey || req.headers['x-teacher-key'] || '').trim();
  if (!provided || !safeEqual(provided, teacherKey)) {
    return res.status(401).json({
      ok: false,
      error: provided ? '老师口令不正确' : '请输入老师口令',
    });
  }

  const action = String(body.action || '').trim();
  if (action === 'auth') {
    return res.status(200).json({ ok: true });
  }

  const issueNumber = Number(body.issueNumber);
  if (!Number.isInteger(issueNumber) || issueNumber <= 0) {
    return res.status(400).json({ ok: false, error: '问题编号不正确' });
  }

  const repo = (process.env.GITHUB_REPO || DEFAULT_REPO).trim();
  const headers = ghHeaders(token);

  try {
    if (action === 'reply') {
      const rawText = String(body.text || '').trim();
      if (rawText.length > 2000) {
        return res.status(400).json({ ok: false, error: '回复请控制在 2000 字以内' });
      }
      const rawImages = Array.isArray(body.images) ? body.images.slice(0, MAX_IMAGES) : [];
      const parsedImages = [];
      for (const img of rawImages) {
        const p = parseDataUrl(img);
        if (!p) return res.status(400).json({ ok: false, error: '只支持 JPG / PNG / WebP 格式图片' });
        if (p.error) return res.status(400).json({ ok: false, error: p.error });
        parsedImages.push(p);
      }
      if (!rawText && parsedImages.length === 0) {
        return res.status(400).json({ ok: false, error: '请写点回复内容，或至少附 1 张图' });
      }

      const imageUrls = [];
      if (parsedImages.length > 0) {
        const br = await ensureImageBranch(repo, headers);
        if (!br.ok) {
          return res.status(502).json({
            ok: false,
            error: `图片上传失败 (${br.status})：请确认 Token 有 Contents: Read and write 权限`,
          });
        }
        for (let i = 0; i < parsedImages.length; i++) {
          const up = await uploadImageToGitHub(repo, headers, parsedImages[i], i);
          if (!up.ok) {
            return res.status(502).json({
              ok: false,
              error: `第 ${i + 1} 张图上传失败 (${up.status})：${up.message}`,
            });
          }
          imageUrls.push(up.url);
        }
      }

      const parts = [];
      if (rawText) parts.push(rawText);
      if (imageUrls.length > 0) {
        if (parts.length > 0) parts.push('');
        imageUrls.forEach((u, i) => parts.push(`![回复图${i + 1}](${u})`));
      }

      const cRes = await fetch(`https://api.github.com/repos/${repo}/issues/${issueNumber}/comments`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ body: parts.join('\n') }),
      });
      if (!cRes.ok) {
        const err = await cRes.json().catch(() => ({}));
        return res.status(502).json({
          ok: false,
          error: `发送回复失败 (${cRes.status})：${err.message || '请检查 Token 权限'}`,
        });
      }
      const comment = await cRes.json();

      let closed = false;
      if (body.closeAfter) {
        const stRes = await fetch(`https://api.github.com/repos/${repo}/issues/${issueNumber}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ state: 'closed' }),
        });
        closed = stRes.ok;
      }

      return res.status(200).json({
        ok: true,
        closed,
        reply: {
          id: comment.id,
          author: (comment.user && comment.user.login) || '老师',
          body: rawText,
          images: imageUrls,
          createdAt: comment.created_at,
        },
      });
    }

    if (action === 'status') {
      const nextState = body.state === 'open' ? 'open' : 'closed';
      const stRes = await fetch(`https://api.github.com/repos/${repo}/issues/${issueNumber}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ state: nextState }),
      });
      if (!stRes.ok) {
        const err = await stRes.json().catch(() => ({}));
        return res.status(502).json({
          ok: false,
          error: `更新状态失败 (${stRes.status})：${err.message || '请检查 Token 权限'}`,
        });
      }
      return res.status(200).json({ ok: true, status: nextState === 'closed' ? 'solved' : 'open' });
    }

    if (action === 'delete') {
      // First try permanent deletion via GraphQL deleteIssue (only works if token/owner allows it)
      let deleted = false;
      try {
        const getRes = await fetch(`https://api.github.com/repos/${repo}/issues/${issueNumber}`, { headers });
        if (getRes.ok) {
          const issueObj = await getRes.json();
          if (issueObj && issueObj.node_id) {
            const gqlRes = await fetch('https://api.github.com/graphql', {
              method: 'POST',
              headers,
              body: JSON.stringify({
                query: 'mutation($id:ID!){deleteIssue(input:{issueId:$id}){clientMutationId}}',
                variables: { id: issueObj.node_id },
              }),
            });
            const gqlData = await gqlRes.json().catch(() => ({}));
            if (gqlRes.ok && !gqlData.errors) {
              deleted = true;
            }
          }
        }
      } catch (_) {}

      if (deleted) {
        return res.status(200).json({ ok: true, mode: 'deleted' });
      }

      // Clean fallback: remove 'question' label + close Issue so it vanishes from the website immediately
      const rmRes = await fetch(`https://api.github.com/repos/${repo}/issues/${issueNumber}/labels/question`, {
        method: 'DELETE',
        headers,
      });
      const closeRes = await fetch(`https://api.github.com/repos/${repo}/issues/${issueNumber}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ state: 'closed' }),
      });

      if (!closeRes.ok && !rmRes.ok) {
        const err = await closeRes.json().catch(() => ({}));
        return res.status(502).json({
          ok: false,
          error: `移除失败 (${closeRes.status})：${err.message || '请检查 Token 权限'}`,
        });
      }

      return res.status(200).json({ ok: true, mode: 'hidden' });
    }

    return res.status(400).json({ ok: false, error: '未知操作' });
  } catch (_) {
    return res.status(502).json({ ok: false, error: '网络波动，暂时连不上 GitHub' });
  }
};
