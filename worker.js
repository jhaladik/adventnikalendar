// Advent Calendar API - Cloudflare Worker
// Requires: KV namespace "ADVENT_KV" and R2 bucket "ADVENT_PHOTOS"

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

// Generate random ID
function generateId(length = 8) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let result = '';
  for (let i = 0; i < length; i++) {
    result += chars[Math.floor(Math.random() * chars.length)];
  }
  return result;
}

// Generate invite code (readable)
function generateInviteCode() {
  const words = ['santa', 'snow', 'gift', 'star', 'bell', 'tree', 'candy', 'angel', 'light', 'joy'];
  const word1 = words[Math.floor(Math.random() * words.length)];
  const word2 = words[Math.floor(Math.random() * words.length)];
  const num = Math.floor(Math.random() * 100);
  return `${word1}-${word2}-${num}`;
}

export default {
  async fetch(request, env, ctx) {
    // Handle CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      // Serve frontend
      if (path === '/' || path === '/index.html') {
        return new Response(HTML_CONTENT, {
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }

      // API Routes
      if (path === '/api/groups' && request.method === 'POST') {
        return await createGroup(request, env);
      }

      if (path.match(/^\/api\/groups\/[a-z0-9-]+$/) && request.method === 'GET') {
        const inviteCode = path.split('/')[3];
        return await getGroup(inviteCode, env);
      }

      if (path.match(/^\/api\/groups\/[a-z0-9-]+\/join$/) && request.method === 'POST') {
        const inviteCode = path.split('/')[3];
        return await joinGroup(request, inviteCode, env);
      }

      if (path.match(/^\/api\/groups\/[a-z0-9-]+\/progress$/) && request.method === 'POST') {
        const inviteCode = path.split('/')[3];
        return await updateProgress(request, inviteCode, env);
      }

      if (path.match(/^\/api\/groups\/[a-z0-9-]+\/photo$/) && request.method === 'POST') {
        const inviteCode = path.split('/')[3];
        return await uploadPhoto(request, inviteCode, env);
      }

      if (path.match(/^\/api\/photos\//) && request.method === 'GET') {
        const photoPath = path.replace('/api/photos/', '');
        return await getPhoto(photoPath, env);
      }

      // Admin endpoint to list all groups
      if (path === '/api/admin/groups' && request.method === 'GET') {
        return await listAllGroups(env);
      }

      // Serve static files or return 404
      return new Response(JSON.stringify({ error: 'Not found' }), {
        status: 404,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });

    } catch (error) {
      console.error('Error:', error);
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }
  },
};

// Create a new group
async function createGroup(request, env) {
  const { creatorName, groupName } = await request.json();

  if (!creatorName || !groupName) {
    return new Response(JSON.stringify({ error: 'Missing creatorName or groupName' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const inviteCode = generateInviteCode();
  const odatId = generateId();
  const now = new Date().toISOString();

  const group = {
    id: generateId(12),
    inviteCode,
    name: groupName,
    createdAt: now,
    members: {
      [odatId]: {
        id: odatId,
        name: creatorName,
        joinedAt: now,
        completedTasks: {},
        photos: {},
      },
    },
  };

  await env.ADVENT_KV.put(`group:${inviteCode}`, JSON.stringify(group));

  return new Response(JSON.stringify({
    success: true,
    inviteCode,
    odatId,
    group: sanitizeGroup(group),
  }), {
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

// Get group data
async function getGroup(inviteCode, env) {
  const groupData = await env.ADVENT_KV.get(`group:${inviteCode}`);

  if (!groupData) {
    return new Response(JSON.stringify({ error: 'Group not found' }), {
      status: 404,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const group = JSON.parse(groupData);

  return new Response(JSON.stringify({
    success: true,
    group: sanitizeGroup(group),
  }), {
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

// Join existing group
async function joinGroup(request, inviteCode, env) {
  const { memberName } = await request.json();

  if (!memberName) {
    return new Response(JSON.stringify({ error: 'Missing memberName' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const groupData = await env.ADVENT_KV.get(`group:${inviteCode}`);

  if (!groupData) {
    return new Response(JSON.stringify({ error: 'Group not found' }), {
      status: 404,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const group = JSON.parse(groupData);
  const memberId = generateId();
  const now = new Date().toISOString();

  group.members[memberId] = {
    id: memberId,
    name: memberName,
    joinedAt: now,
    completedTasks: {},
    photos: {},
  };

  await env.ADVENT_KV.put(`group:${inviteCode}`, JSON.stringify(group));

  return new Response(JSON.stringify({
    success: true,
    odatId: memberId,
    group: sanitizeGroup(group),
  }), {
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

// Update member's progress
async function updateProgress(request, inviteCode, env) {
  const { odatId, taskId, completed } = await request.json();

  if (!odatId || taskId === undefined) {
    return new Response(JSON.stringify({ error: 'Missing odatId or taskId' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const groupData = await env.ADVENT_KV.get(`group:${inviteCode}`);

  if (!groupData) {
    return new Response(JSON.stringify({ error: 'Group not found' }), {
      status: 404,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const group = JSON.parse(groupData);

  if (!group.members[odatId]) {
    return new Response(JSON.stringify({ error: 'Member not found' }), {
      status: 404,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const now = new Date().toISOString();

  if (completed) {
    group.members[odatId].completedTasks[taskId] = {
      completedAt: now,
    };
  } else {
    delete group.members[odatId].completedTasks[taskId];
  }

  await env.ADVENT_KV.put(`group:${inviteCode}`, JSON.stringify(group));

  return new Response(JSON.stringify({
    success: true,
    group: sanitizeGroup(group),
  }), {
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

// Upload photo for a task
async function uploadPhoto(request, inviteCode, env) {
  const formData = await request.formData();
  const odatId = formData.get('memberId');
  const taskId = parseInt(formData.get('taskId'), 10);
  const photo = formData.get('photo');

  if (!odatId || isNaN(taskId) || !photo) {
    return new Response(JSON.stringify({ error: 'Missing memberId, taskId, or photo' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const groupData = await env.ADVENT_KV.get(`group:${inviteCode}`);

  if (!groupData) {
    return new Response(JSON.stringify({ error: 'Group not found' }), {
      status: 404,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const group = JSON.parse(groupData);

  if (!group.members[odatId]) {
    return new Response(JSON.stringify({ error: 'Member not found' }), {
      status: 404,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  // Upload to R2
  const photoId = generateId(16);
  const extension = photo.name?.split('.').pop() || 'jpg';
  const photoKey = `${inviteCode}/${odatId}/${taskId}/${photoId}.${extension}`;

  await env.ADVENT_PHOTOS.put(photoKey, photo.stream(), {
    httpMetadata: {
      contentType: photo.type || 'image/jpeg',
    },
  });

  // Update group data
  const now = new Date().toISOString();
  group.members[odatId].photos[taskId] = {
    photoKey,
    uploadedAt: now,
  };

  // Also mark task as completed
  group.members[odatId].completedTasks[taskId] = {
    completedAt: now,
    hasPhoto: true,
  };

  await env.ADVENT_KV.put(`group:${inviteCode}`, JSON.stringify(group));

  return new Response(JSON.stringify({
    success: true,
    photoUrl: `/api/photos/${photoKey}`,
    group: sanitizeGroup(group),
  }), {
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

// Get photo from R2
async function getPhoto(photoPath, env) {
  const object = await env.ADVENT_PHOTOS.get(photoPath);

  if (!object) {
    return new Response('Photo not found', { status: 404 });
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  headers.set('Cache-Control', 'public, max-age=86400');

  return new Response(object.body, { headers });
}

// Admin: List all groups with stats
async function listAllGroups(env) {
  const keys = await env.ADVENT_KV.list({ prefix: 'group:' });

  const groups = [];
  for (const key of keys.keys) {
    const groupData = await env.ADVENT_KV.get(key.name);
    if (groupData) {
      const group = JSON.parse(groupData);
      const members = Object.values(group.members);

      groups.push({
        inviteCode: group.inviteCode,
        name: group.name,
        createdAt: group.createdAt,
        memberCount: members.length,
        members: members.map(m => ({
          name: m.name,
          completedCount: Object.keys(m.completedTasks || {}).length,
          photoCount: Object.keys(m.photos || {}).length,
          completedTasks: m.completedTasks,
          photos: m.photos,
        })),
      });
    }
  }

  return new Response(JSON.stringify({ success: true, groups }), {
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

// Remove sensitive data from group before sending to client
function sanitizeGroup(group) {
  return {
    id: group.id,
    name: group.name,
    inviteCode: group.inviteCode,
    createdAt: group.createdAt,
    members: Object.values(group.members).map(m => ({
      id: m.id,
      name: m.name,
      joinedAt: m.joinedAt,
      completedTasks: m.completedTasks,
      photos: m.photos,
    })),
  };
}

// HTML Content - embedded for single-file deployment
const HTML_CONTENT = `<!DOCTYPE html>
<html lang="cs">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <title>Adventní Kalendář 2025</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600;700;800&family=Crimson+Text:wght@400;600&display=swap" rel="stylesheet">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    body { font-family: 'Crimson Text', Georgia, serif; background: linear-gradient(180deg, #0a0f1a 0%, #1a1f35 50%, #0d1525 100%); min-height: 100vh; min-height: 100dvh; overflow-x: hidden; position: relative; }
    .stars { position: fixed; inset: 0; background: radial-gradient(2px 2px at 20px 30px, rgba(255,255,255,0.8), transparent), radial-gradient(2px 2px at 40px 70px, rgba(255,255,255,0.6), transparent), radial-gradient(1px 1px at 90px 40px, rgba(255,255,255,0.9), transparent), radial-gradient(2px 2px at 130px 80px, rgba(255,255,255,0.5), transparent), radial-gradient(1px 1px at 160px 120px, rgba(255,255,255,0.7), transparent); background-size: 200px 180px; animation: pulse 4s ease-in-out infinite; pointer-events: none; z-index: 0; }
    .snowflake { position: fixed; color: white; pointer-events: none; z-index: 1; animation: fall linear infinite; text-shadow: 0 0 5px rgba(255,255,255,0.5); }
    @keyframes fall { 0% { transform: translateY(-10vh) rotate(0deg); } 100% { transform: translateY(110vh) rotate(360deg); } }
    @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.7; } }
    @keyframes shimmer { 0% { background-position: -200% 0; } 100% { background-position: 200% 0; } }
    @keyframes glow { 0%, 100% { box-shadow: 0 0 15px rgba(255,200,100,0.3); } 50% { box-shadow: 0 0 25px rgba(255,200,100,0.5); } }
    @keyframes bounce { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-8px); } }
    @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
    @keyframes scaleIn { from { opacity: 0; transform: scale(0.9) translateY(20px); } to { opacity: 1; transform: scale(1) translateY(0); } }
    @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
    .container { padding: 20px 16px 40px; position: relative; z-index: 10; max-width: 440px; margin: 0 auto; }
    .onboarding { min-height: 100vh; min-height: 100dvh; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 20px; text-align: center; }
    .onboarding h1 { font-family: 'Playfair Display', Georgia, serif; font-size: 42px; font-weight: 800; color: #fff; margin-bottom: 8px; text-shadow: 0 2px 20px rgba(255,200,100,0.3); }
    .onboarding .subtitle { font-size: 18px; color: rgba(255,255,255,0.6); margin-bottom: 40px; }
    .onboarding-card { background: linear-gradient(145deg, rgba(255,255,255,0.08) 0%, rgba(255,255,255,0.02) 100%); border: 1px solid rgba(255,255,255,0.1); border-radius: 20px; padding: 28px; width: 100%; max-width: 340px; backdrop-filter: blur(10px); }
    .input-group { margin-bottom: 16px; text-align: left; }
    .input-group label { display: block; font-size: 14px; color: rgba(255,255,255,0.6); margin-bottom: 6px; }
    .input-group input { width: 100%; padding: 14px 16px; border-radius: 12px; border: 1px solid rgba(255,255,255,0.15); background: rgba(255,255,255,0.05); color: #fff; font-size: 16px; font-family: inherit; transition: all 0.2s; }
    .input-group input:focus { outline: none; border-color: rgba(201,162,39,0.5); background: rgba(255,255,255,0.08); }
    .input-group input::placeholder { color: rgba(255,255,255,0.3); }
    .divider { display: flex; align-items: center; margin: 24px 0; color: rgba(255,255,255,0.4); font-size: 14px; }
    .divider::before, .divider::after { content: ''; flex: 1; height: 1px; background: rgba(255,255,255,0.1); }
    .divider span { padding: 0 16px; }
    .btn { width: 100%; padding: 14px 20px; border-radius: 12px; font-size: 15px; font-weight: 600; cursor: pointer; transition: all 0.2s ease; font-family: inherit; display: flex; align-items: center; justify-content: center; gap: 8px; }
    .btn-primary { border: none; background: linear-gradient(135deg, #c9a227 0%, #8b6914 100%); color: #fff; box-shadow: 0 4px 15px rgba(201,162,39,0.4); }
    .btn-secondary { border: 1px solid rgba(255,255,255,0.2); background: transparent; color: rgba(255,255,255,0.7); margin-top: 12px; }
    .btn:active { transform: scale(0.97); }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .btn .spinner { width: 18px; height: 18px; border: 2px solid rgba(255,255,255,0.3); border-top-color: #fff; border-radius: 50%; animation: spin 0.8s linear infinite; }
    header { text-align: center; margin-bottom: 20px; }
    header h1 { font-family: 'Playfair Display', Georgia, serif; font-size: 32px; font-weight: 800; color: #fff; margin: 0 0 4px 0; text-shadow: 0 2px 20px rgba(255,200,100,0.3); }
    .group-name { font-size: 15px; color: rgba(255,255,255,0.5); margin-bottom: 16px; }
    .group-name span { color: #c9a227; cursor: pointer; }
    .tabs { display: flex; gap: 8px; margin-bottom: 20px; background: rgba(255,255,255,0.05); border-radius: 12px; padding: 4px; }
    .tab { flex: 1; padding: 10px; border: none; background: transparent; color: rgba(255,255,255,0.5); font-size: 14px; font-weight: 600; border-radius: 8px; cursor: pointer; transition: all 0.2s; font-family: inherit; }
    .tab.active { background: rgba(255,255,255,0.1); color: #fff; }
    .progress-container { background: rgba(255,255,255,0.1); border-radius: 20px; height: 10px; overflow: hidden; border: 1px solid rgba(255,255,255,0.1); margin-bottom: 6px; }
    .progress-bar { height: 100%; background: linear-gradient(90deg, #c9a227, #f0d55a, #c9a227); background-size: 200% 100%; animation: shimmer 2s linear infinite; border-radius: 20px; transition: width 0.5s ease-out; }
    .progress-text { font-size: 13px; color: rgba(255,255,255,0.5); margin-bottom: 16px; }
    .calendar-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
    .day { aspect-ratio: 1; border-radius: 14px; border: 1px solid rgba(255,255,255,0.15); background: linear-gradient(145deg, rgba(255,255,255,0.08) 0%, rgba(255,255,255,0.02) 100%); cursor: pointer; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; transition: all 0.3s ease; position: relative; overflow: hidden; box-shadow: 0 4px 15px rgba(0,0,0,0.2); }
    .day:active { transform: scale(0.95); }
    .day::before { content: ''; position: absolute; inset: 0; background: radial-gradient(circle at 50% 30%, rgba(255,200,100,0.15) 0%, transparent 70%); pointer-events: none; }
    .day.completed { border: 2px solid rgba(201,162,39,0.5); background: linear-gradient(145deg, rgba(201,162,39,0.2) 0%, rgba(139,105,20,0.1) 100%); animation: glow 3s ease-in-out infinite; }
    .day.has-photo { border-color: rgba(100,200,150,0.6); }
    .day.locked { opacity: 0.5; cursor: not-allowed; }
    .day.locked:active { transform: none; }
    .day.locked .day-number { color: rgba(255,255,255,0.4); }
    .day.locked .day-emoji { opacity: 0.4; }
    .lock-badge { position: absolute; top: 5px; right: 5px; font-size: 10px; }
    .day-number { font-family: 'Playfair Display', Georgia, serif; font-size: 22px; font-weight: 700; color: rgba(255,255,255,0.9); line-height: 1; }
    .day.completed .day-number { color: #c9a227; }
    .day-emoji { font-size: 14px; opacity: 0.6; }
    .day.completed .day-emoji { opacity: 1; }
    .check-badge { position: absolute; top: 5px; right: 5px; width: 16px; height: 16px; border-radius: 50%; background: linear-gradient(135deg, #c9a227, #8b6914); display: flex; align-items: center; justify-content: center; font-size: 9px; color: #fff; }
    .photo-badge { position: absolute; top: 5px; left: 5px; font-size: 10px; }
    .group-section { margin-top: 24px; }
    .section-title { font-family: 'Playfair Display', Georgia, serif; font-size: 18px; color: #fff; margin-bottom: 12px; }
    .member-list { display: flex; flex-direction: column; gap: 10px; }
    .member-card { background: rgba(255,255,255,0.05); border-radius: 12px; padding: 14px; display: flex; align-items: center; gap: 12px; }
    .member-avatar { width: 40px; height: 40px; border-radius: 50%; background: linear-gradient(135deg, #c9a227 0%, #8b6914 100%); display: flex; align-items: center; justify-content: center; font-size: 18px; font-weight: 700; color: #fff; font-family: 'Playfair Display', Georgia, serif; }
    .member-avatar.me { background: linear-gradient(135deg, #64c896 0%, #3d8f6a 100%); }
    .member-info { flex: 1; }
    .member-name { font-size: 15px; color: #fff; font-weight: 600; }
    .member-name .you { color: rgba(255,255,255,0.4); font-weight: 400; }
    .member-progress { font-size: 13px; color: rgba(255,255,255,0.5); }
    .member-bar { width: 60px; height: 6px; background: rgba(255,255,255,0.1); border-radius: 3px; overflow: hidden; }
    .member-bar-fill { height: 100%; background: linear-gradient(90deg, #c9a227, #f0d55a); border-radius: 3px; transition: width 0.5s; }
    .gallery-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
    .gallery-item { aspect-ratio: 1; border-radius: 12px; overflow: hidden; position: relative; cursor: pointer; background: rgba(255,255,255,0.05); }
    .gallery-item img { width: 100%; height: 100%; object-fit: cover; }
    .gallery-item .overlay { position: absolute; bottom: 0; left: 0; right: 0; padding: 8px; background: linear-gradient(transparent, rgba(0,0,0,0.8)); font-size: 11px; color: rgba(255,255,255,0.8); }
    .gallery-empty { grid-column: 1 / -1; text-align: center; padding: 40px 20px; color: rgba(255,255,255,0.4); }
    .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.85); backdrop-filter: blur(10px); display: none; align-items: center; justify-content: center; z-index: 2000; padding: 20px; animation: fadeIn 0.3s ease-out; }
    .modal-overlay.active { display: flex; }
    .modal { background: linear-gradient(145deg, #1a2a3a 0%, #0d1520 100%); border-radius: 24px; padding: 28px; max-width: 340px; width: 100%; border: 1px solid rgba(255,255,255,0.1); box-shadow: 0 25px 50px rgba(0,0,0,0.5); animation: scaleIn 0.3s ease-out; position: relative; overflow: hidden; max-height: 90vh; overflow-y: auto; }
    .modal-glow { position: absolute; top: -50%; left: -50%; width: 200%; height: 200%; background: radial-gradient(circle at 50% 50%, rgba(255,200,100,0.1) 0%, transparent 50%); pointer-events: none; }
    .modal-day { position: absolute; top: 12px; right: 16px; font-size: 42px; font-weight: 800; color: rgba(255,255,255,0.08); font-family: 'Playfair Display', Georgia, serif; }
    .modal-emoji { font-size: 56px; margin-bottom: 16px; animation: bounce 1s ease-in-out infinite; }
    .modal-title { font-family: 'Playfair Display', Georgia, serif; font-size: 26px; font-weight: 700; color: #fff; margin: 0 0 10px 0; }
    .modal-task { font-size: 16px; line-height: 1.6; color: rgba(255,255,255,0.75); margin: 0 0 20px 0; }
    .photo-requirement { background: rgba(100,200,150,0.15); border: 1px solid rgba(100,200,150,0.3); border-radius: 10px; padding: 12px; margin-bottom: 20px; font-size: 14px; color: rgba(255,255,255,0.8); display: flex; align-items: center; gap: 8px; }
    .photo-upload-area { border: 2px dashed rgba(255,255,255,0.2); border-radius: 12px; padding: 24px; text-align: center; margin-bottom: 20px; cursor: pointer; transition: all 0.2s; }
    .photo-upload-area:hover { border-color: rgba(201,162,39,0.5); background: rgba(255,255,255,0.02); }
    .photo-upload-area.has-preview { padding: 0; border: none; }
    .photo-upload-area img { width: 100%; border-radius: 12px; }
    .photo-upload-area .upload-icon { font-size: 32px; margin-bottom: 8px; }
    .photo-upload-area .upload-text { color: rgba(255,255,255,0.5); font-size: 14px; }
    .modal-buttons { display: flex; gap: 10px; }
    .modal-buttons .btn { flex: 1; }
    .modal-buttons .btn-primary { flex: 2; }
    .btn-primary.completed { background: linear-gradient(135deg, #2d5a3d 0%, #1a3d28 100%); }
    .btn-photo { background: linear-gradient(135deg, #64c896 0%, #3d8f6a 100%); box-shadow: 0 4px 15px rgba(100,200,150,0.3); }
    .share-code { background: rgba(255,255,255,0.08); border-radius: 12px; padding: 16px; text-align: center; margin: 20px 0; }
    .share-code .code { font-family: 'Playfair Display', Georgia, serif; font-size: 28px; font-weight: 700; color: #c9a227; letter-spacing: 2px; }
    .share-code .label { font-size: 13px; color: rgba(255,255,255,0.5); margin-top: 4px; }
    .photo-modal-img { width: 100%; border-radius: 12px; margin-bottom: 16px; }
    .photo-modal-info { text-align: center; color: rgba(255,255,255,0.7); }
    footer { text-align: center; margin-top: 28px; }
    footer p { font-size: 13px; color: rgba(255,255,255,0.4); }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div class="stars"></div>
  <div id="snow-container"></div>
  <div class="onboarding" id="onboarding-screen">
    <h1>🎄</h1>
    <h1>Adventní Kalendář</h1>
    <p class="subtitle">24 výzev do Vánoc</p>
    <div class="onboarding-card">
      <div id="create-form">
        <div class="input-group">
          <label>Tvoje jméno</label>
          <input type="text" id="input-name" placeholder="např. Petr" maxlength="20">
        </div>
        <div class="input-group">
          <label>Název skupiny</label>
          <input type="text" id="input-group-name" placeholder="např. Rodina Novákovi" maxlength="30">
        </div>
        <button class="btn btn-primary" id="btn-create-group">Vytvořit skupinu</button>
        <div class="divider"><span>nebo</span></div>
        <button class="btn btn-secondary" id="btn-show-join">Připojit se ke skupině</button>
      </div>
      <div id="join-form" class="hidden">
        <div class="input-group">
          <label>Tvoje jméno</label>
          <input type="text" id="input-join-name" placeholder="např. Jana" maxlength="20">
        </div>
        <div class="input-group">
          <label>Kód skupiny</label>
          <input type="text" id="input-invite-code" placeholder="např. santa-snow-42" maxlength="30">
        </div>
        <button class="btn btn-primary" id="btn-join-group">Připojit se</button>
        <button class="btn btn-secondary" id="btn-show-create">← Zpět</button>
      </div>
    </div>
  </div>
  <div class="container hidden" id="main-app">
    <header>
      <h1>Adventní Kalendář</h1>
      <p class="group-name"><span id="group-name-display">Načítání...</span> · <span id="share-link">Sdílet</span></p>
    </header>
    <div class="tabs">
      <button class="tab active" data-tab="calendar">Kalendář</button>
      <button class="tab" data-tab="group">Skupina</button>
      <button class="tab" data-tab="gallery">Galerie</button>
    </div>
    <div id="tab-calendar">
      <div class="progress-container"><div class="progress-bar" id="progress-bar"></div></div>
      <p class="progress-text"><span id="completed-count">0</span> z 24 splněno</p>
      <div class="calendar-grid" id="calendar-grid"></div>
    </div>
    <div id="tab-group" class="hidden">
      <div class="group-section">
        <h3 class="section-title">Členové skupiny</h3>
        <div class="member-list" id="member-list"></div>
      </div>
    </div>
    <div id="tab-gallery" class="hidden">
      <div class="group-section">
        <h3 class="section-title">Fotky ze skupiny</h3>
        <div class="gallery-grid" id="gallery-grid"></div>
      </div>
    </div>
    <footer><p>🎄 Veselé Vánoce 2025 🎄</p></footer>
  </div>
  <div class="modal-overlay" id="task-modal">
    <div class="modal">
      <div class="modal-glow"></div>
      <div class="modal-day" id="modal-day"></div>
      <div class="modal-emoji" id="modal-emoji"></div>
      <h2 class="modal-title" id="modal-title"></h2>
      <p class="modal-task" id="modal-task"></p>
      <div id="photo-section" class="hidden">
        <div class="photo-requirement">📸 Tento úkol vyžaduje fotku jako důkaz!</div>
        <div class="photo-upload-area" id="photo-upload-area">
          <div class="upload-icon">📷</div>
          <div class="upload-text">Klikni pro nahrání fotky</div>
        </div>
        <input type="file" id="photo-input" accept="image/*" capture="environment" style="display:none">
      </div>
      <div class="modal-buttons">
        <button class="btn btn-secondary" id="modal-close">Zavřít</button>
        <button class="btn btn-primary" id="modal-complete">Splnit úkol</button>
      </div>
    </div>
  </div>
  <div class="modal-overlay" id="share-modal">
    <div class="modal">
      <div class="modal-glow"></div>
      <h2 class="modal-title">Sdílej skupinu</h2>
      <p class="modal-task">Pozvi kamarády do adventní výzvy:</p>
      <div class="share-code">
        <div class="code" id="share-code-display"></div>
        <div class="label">Kód pro připojení</div>
      </div>
      <div class="modal-buttons" style="flex-direction:column;gap:10px">
        <button class="btn btn-primary" id="btn-native-share">📤 Sdílet</button>
        <button class="btn btn-secondary" id="btn-copy-code" style="margin-top:0">📋 Kopírovat pozvánku</button>
      </div>
      <button class="btn btn-secondary" id="share-modal-close" style="margin-top:10px">Zavřít</button>
    </div>
  </div>
  <div class="modal-overlay" id="photo-view-modal">
    <div class="modal">
      <img class="photo-modal-img" id="photo-view-img" src="" alt="">
      <div class="photo-modal-info" id="photo-view-info"></div>
      <button class="btn btn-secondary" id="photo-view-close" style="margin-top:16px">Zavřít</button>
    </div>
  </div>
  <script>
    const API_BASE = '';
    const tasks = [
      { id: 1, emoji: "💪", title: "Ranní energie", task: "20 dřepů hned po probuzení", requiresPhoto: false },
      { id: 2, emoji: "🚶", title: "Digitální detox", task: "10 minut procházka bez telefonu", requiresPhoto: false },
      { id: 3, emoji: "🚿", title: "Ledová výzva", task: "Studená sprcha (alespoň 30 sekund)", requiresPhoto: false },
      { id: 4, emoji: "🙏", title: "Vděčnost", task: "Napiš 3 věci, za které jsi dnes vděčný", requiresPhoto: false },
      { id: 5, emoji: "🧘", title: "Klid mysli", task: "5 minut meditace nebo ticha", requiresPhoto: false },
      { id: 6, emoji: "💌", title: "Spojení", task: "Pošli zprávu někomu, koho máš rád", requiresPhoto: false },
      { id: 7, emoji: "🎨", title: "Kreativita", task: "Nakresli cokoliv za 5 minut", requiresPhoto: true },
      { id: 8, emoji: "📖", title: "Vypravěč", task: "Vymysli příběh na 3 věty", requiresPhoto: false },
      { id: 9, emoji: "📸", title: "Krása kolem", task: "Vyfoť něco krásného ve svém okolí", requiresPhoto: true },
      { id: 10, emoji: "🎁", title: "Radost", task: "Udělej někomu neočekávanou radost", requiresPhoto: false },
      { id: 11, emoji: "♻️", title: "Očista", task: "Daruj něco, co už nepotřebuješ", requiresPhoto: false },
      { id: 12, emoji: "😊", title: "Laskavost", task: "Pochval cizího člověka", requiresPhoto: false },
      { id: 13, emoji: "🤐", title: "Pozitivita", task: "Celý den bez stěžování", requiresPhoto: false },
      { id: 14, emoji: "🍽️", title: "Gurmán", task: "Ochutnej něco, co jsi nikdy nezkusil", requiresPhoto: true },
      { id: 15, emoji: "🌍", title: "Polyglot", task: "Nauč se 5 slov v novém jazyce", requiresPhoto: false },
      { id: 16, emoji: "🎲", title: "Hráč", task: "Zahraj si deskovou hru s někým", requiresPhoto: true },
      { id: 17, emoji: "🪄", title: "Magie", task: "Nauč se kouzelnický trik", requiresPhoto: false },
      { id: 18, emoji: "💃", title: "Tanec", task: "Zatancuj si na oblíbenou písničku", requiresPhoto: false },
      { id: 19, emoji: "📵", title: "Offline", task: "Hodina bez obrazovky", requiresPhoto: false },
      { id: 20, emoji: "🧹", title: "Minimalismus", task: "Vymaž 10 appek/souborů, co nepotřebuješ", requiresPhoto: false },
      { id: 21, emoji: "🍪", title: "Pekař", task: "Upeč nebo připrav něco sladkého", requiresPhoto: true },
      { id: 22, emoji: "✉️", title: "Tradice", task: "Napiš rukou dopis nebo přání", requiresPhoto: true },
      { id: 23, emoji: "🎄", title: "Koleda", task: "Zazpívej koledu (sám nebo s někým)", requiresPhoto: false },
      { id: 24, emoji: "📷", title: "Foto roku", task: "Udělej si slavnostní selfie", requiresPhoto: true },
    ];
    let state = { odatId: null, inviteCode: null, group: null, currentTaskId: null, selectedPhoto: null };
    async function api(endpoint, options = {}) {
      const res = await fetch(API_BASE + endpoint, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers } });
      return res.json();
    }
    function saveLocal() { localStorage.setItem('adventState', JSON.stringify({ odatId: state.odatId, inviteCode: state.inviteCode })); }
    function loadLocal() {
      const saved = localStorage.getItem('adventState');
      if (saved) { const data = JSON.parse(saved); state.odatId = data.odatId; state.inviteCode = data.inviteCode; return true; }
      return false;
    }
    async function init() {
      createSnowflakes();
      if (loadLocal() && state.inviteCode) { try { await refreshGroup(); showMainApp(); } catch (e) { showOnboarding(); } }
      else { showOnboarding(); }
    }
    async function refreshGroup() {
      const res = await api('/api/groups/' + state.inviteCode);
      if (res.success) { state.group = res.group; render(); }
    }
    function showOnboarding() { document.getElementById('onboarding-screen').classList.remove('hidden'); document.getElementById('main-app').classList.add('hidden'); }
    function showMainApp() { document.getElementById('onboarding-screen').classList.add('hidden'); document.getElementById('main-app').classList.remove('hidden'); render(); }
    function render() {
      if (!state.group) return;
      const me = state.group.members.find(m => m.id === state.odatId);
      const myCompleted = me ? Object.keys(me.completedTasks || {}) : [];
      document.getElementById('group-name-display').textContent = state.group.name;
      document.getElementById('share-code-display').textContent = state.group.inviteCode;
      document.getElementById('completed-count').textContent = myCompleted.length;
      document.getElementById('progress-bar').style.width = (myCompleted.length / 24) * 100 + '%';
      renderCalendar(me); renderMembers(); renderGallery();
    }
    function getCurrentAdventDay() {
      const now = new Date();
      const month = now.getMonth();
      const day = now.getDate();
      if (month === 11 && day >= 1 && day <= 24) return day;
      if (month === 11 && day > 24) return 24;
      return 0;
    }
    function renderCalendar(me) {
      const grid = document.getElementById('calendar-grid');
      grid.innerHTML = '';
      const currentDay = getCurrentAdventDay();
      tasks.forEach(task => {
        const completed = me?.completedTasks?.[task.id];
        const hasPhoto = me?.photos?.[task.id];
        const isLocked = task.id > currentDay;
        const dayEl = document.createElement('button');
        dayEl.className = 'day ' + (completed ? 'completed ' : '') + (hasPhoto ? 'has-photo ' : '') + (isLocked ? 'locked' : '');
        if (isLocked) {
          dayEl.innerHTML = '<div class="lock-badge">🔒</div><span class="day-number">' + task.id + '</span><span class="day-emoji">' + task.emoji + '</span>';
        } else {
          dayEl.innerHTML = (completed ? '<div class="check-badge">✓</div>' : '') + (hasPhoto ? '<div class="photo-badge">📸</div>' : '') + '<span class="day-number">' + task.id + '</span><span class="day-emoji">' + task.emoji + '</span>';
          dayEl.addEventListener('click', () => openTaskModal(task, me));
        }
        grid.appendChild(dayEl);
      });
    }
    function renderMembers() {
      const list = document.getElementById('member-list');
      list.innerHTML = '';
      const sorted = [...state.group.members].sort((a, b) => Object.keys(b.completedTasks || {}).length - Object.keys(a.completedTasks || {}).length);
      sorted.forEach(member => {
        const count = Object.keys(member.completedTasks || {}).length;
        const isMe = member.id === state.odatId;
        const card = document.createElement('div');
        card.className = 'member-card';
        card.innerHTML = '<div class="member-avatar ' + (isMe ? 'me' : '') + '">' + member.name.charAt(0).toUpperCase() + '</div><div class="member-info"><div class="member-name">' + member.name + (isMe ? ' <span class="you">(ty)</span>' : '') + '</div><div class="member-progress">' + count + ' / 24 splněno</div></div><div class="member-bar"><div class="member-bar-fill" style="width: ' + (count / 24) * 100 + '%"></div></div>';
        list.appendChild(card);
      });
    }
    function renderGallery() {
      const grid = document.getElementById('gallery-grid');
      grid.innerHTML = '';
      const photos = [];
      state.group.members.forEach(member => {
        Object.entries(member.photos || {}).forEach(([taskId, photo]) => { photos.push({ member: member.name, taskId: parseInt(taskId), ...photo }); });
      });
      if (photos.length === 0) { grid.innerHTML = '<div class="gallery-empty">📸 Zatím žádné fotky.<br>Splň úkol s fotkou jako první!</div>'; return; }
      photos.sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));
      photos.forEach(photo => {
        const task = tasks.find(t => t.id === photo.taskId);
        const item = document.createElement('div');
        item.className = 'gallery-item';
        item.innerHTML = '<img src="' + API_BASE + '/api/photos/' + photo.photoKey + '" alt="' + (task?.title || '') + '"><div class="overlay">' + photo.member + ' · ' + (task?.emoji || '') + '</div>';
        item.addEventListener('click', () => openPhotoModal(photo, task));
        grid.appendChild(item);
      });
    }
    function openTaskModal(task, me) {
      state.currentTaskId = task.id;
      state.selectedPhoto = null;
      const completed = me?.completedTasks?.[task.id];
      document.getElementById('modal-day').textContent = task.id;
      document.getElementById('modal-emoji').textContent = task.emoji;
      document.getElementById('modal-title').textContent = task.title;
      document.getElementById('modal-task').textContent = task.task;
      const photoSection = document.getElementById('photo-section');
      const completeBtn = document.getElementById('modal-complete');
      const uploadArea = document.getElementById('photo-upload-area');
      if (task.requiresPhoto && !completed) {
        photoSection.classList.remove('hidden');
        uploadArea.innerHTML = '<div class="upload-icon">📷</div><div class="upload-text">Klikni pro nahrání fotky</div>';
        uploadArea.classList.remove('has-preview');
        completeBtn.textContent = 'Nahrát fotku a splnit';
        completeBtn.className = 'btn btn-photo';
      } else {
        photoSection.classList.add('hidden');
        completeBtn.textContent = completed ? '✓ Splněno!' : 'Splnit úkol';
        completeBtn.className = 'btn btn-primary ' + (completed ? 'completed' : '');
      }
      document.getElementById('task-modal').classList.add('active');
    }
    function closeTaskModal() { document.getElementById('task-modal').classList.remove('active'); state.currentTaskId = null; state.selectedPhoto = null; }
    function openPhotoModal(photo, task) {
      document.getElementById('photo-view-img').src = API_BASE + '/api/photos/' + photo.photoKey;
      document.getElementById('photo-view-info').innerHTML = '<strong>' + photo.member + '</strong> · ' + (task?.title || 'Úkol ' + photo.taskId) + '<br><small>' + new Date(photo.uploadedAt).toLocaleDateString('cs-CZ') + '</small>';
      document.getElementById('photo-view-modal').classList.add('active');
    }
    async function createGroup() {
      const name = document.getElementById('input-name').value.trim();
      const groupName = document.getElementById('input-group-name').value.trim();
      if (!name || !groupName) { alert('Vyplň prosím všechna pole'); return; }
      const btn = document.getElementById('btn-create-group');
      btn.disabled = true; btn.innerHTML = '<div class="spinner"></div>';
      try {
        const res = await api('/api/groups', { method: 'POST', body: JSON.stringify({ creatorName: name, groupName }) });
        if (res.success) { state.odatId = res.odatId; state.inviteCode = res.inviteCode; state.group = res.group; saveLocal(); showMainApp(); }
        else { alert('Chyba: ' + res.error); }
      } catch (e) { alert('Nepodařilo se vytvořit skupinu'); }
      btn.disabled = false; btn.textContent = 'Vytvořit skupinu';
    }
    async function joinGroup() {
      const name = document.getElementById('input-join-name').value.trim();
      const code = document.getElementById('input-invite-code').value.trim().toLowerCase();
      if (!name || !code) { alert('Vyplň prosím všechna pole'); return; }
      const btn = document.getElementById('btn-join-group');
      btn.disabled = true; btn.innerHTML = '<div class="spinner"></div>';
      try {
        const res = await api('/api/groups/' + code + '/join', { method: 'POST', body: JSON.stringify({ memberName: name }) });
        if (res.success) { state.odatId = res.odatId; state.inviteCode = code; state.group = res.group; saveLocal(); showMainApp(); }
        else { alert('Skupina nenalezena'); }
      } catch (e) { alert('Nepodařilo se připojit ke skupině'); }
      btn.disabled = false; btn.textContent = 'Připojit se';
    }
    async function completeTask() {
      const task = tasks.find(t => t.id === state.currentTaskId);
      if (!task) return;
      const me = state.group.members.find(m => m.id === state.odatId);
      const completed = me?.completedTasks?.[task.id];
      if (task.requiresPhoto && !completed) {
        if (!state.selectedPhoto) { document.getElementById('photo-input').click(); return; }
        const formData = new FormData();
        formData.append('memberId', state.odatId);
        formData.append('taskId', task.id);
        formData.append('photo', state.selectedPhoto);
        const btn = document.getElementById('modal-complete');
        btn.disabled = true; btn.innerHTML = '<div class="spinner"></div>';
        try {
          const res = await fetch(API_BASE + '/api/groups/' + state.inviteCode + '/photo', { method: 'POST', body: formData });
          const data = await res.json();
          if (data.success) { state.group = data.group; render(); closeTaskModal(); }
        } catch (e) { alert('Nepodařilo se nahrát fotku'); }
        btn.disabled = false; btn.textContent = 'Nahrát fotku a splnit';
        return;
      }
      try {
        const res = await api('/api/groups/' + state.inviteCode + '/progress', { method: 'POST', body: JSON.stringify({ odatId: state.odatId, taskId: task.id, completed: !completed }) });
        if (res.success) { state.group = res.group; render(); closeTaskModal(); }
      } catch (e) { alert('Nepodařilo se aktualizovat úkol'); }
    }
    function switchTab(tabName) {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelector('[data-tab="' + tabName + '"]').classList.add('active');
      document.getElementById('tab-calendar').classList.add('hidden');
      document.getElementById('tab-group').classList.add('hidden');
      document.getElementById('tab-gallery').classList.add('hidden');
      document.getElementById('tab-' + tabName).classList.remove('hidden');
    }
    function createSnowflakes() {
      const container = document.getElementById('snow-container');
      for (let i = 0; i < 25; i++) {
        const flake = document.createElement('div');
        flake.className = 'snowflake';
        flake.textContent = '❄';
        flake.style.left = Math.random() * 100 + '%';
        flake.style.fontSize = (Math.random() * 10 + 8) + 'px';
        flake.style.opacity = Math.random() * 0.6 + 0.4;
        flake.style.animationDuration = (Math.random() * 5 + 8) + 's';
        flake.style.animationDelay = (Math.random() * 5) + 's';
        container.appendChild(flake);
      }
    }
    document.getElementById('btn-create-group').addEventListener('click', createGroup);
    document.getElementById('btn-join-group').addEventListener('click', joinGroup);
    document.getElementById('btn-show-join').addEventListener('click', () => { document.getElementById('create-form').classList.add('hidden'); document.getElementById('join-form').classList.remove('hidden'); });
    document.getElementById('btn-show-create').addEventListener('click', () => { document.getElementById('join-form').classList.add('hidden'); document.getElementById('create-form').classList.remove('hidden'); });
    document.querySelectorAll('.tab').forEach(tab => { tab.addEventListener('click', () => switchTab(tab.dataset.tab)); });
    document.getElementById('modal-close').addEventListener('click', closeTaskModal);
    document.getElementById('modal-complete').addEventListener('click', completeTask);
    document.getElementById('task-modal').addEventListener('click', (e) => { if (e.target.id === 'task-modal') closeTaskModal(); });
    document.getElementById('share-link').addEventListener('click', () => { document.getElementById('share-modal').classList.add('active'); });
    document.getElementById('share-modal-close').addEventListener('click', () => { document.getElementById('share-modal').classList.remove('active'); });
    document.getElementById('share-modal').addEventListener('click', (e) => { if (e.target.id === 'share-modal') document.getElementById('share-modal').classList.remove('active'); });
    function getShareText() { return '🎄 Ahoj! Připoj se k naší adventní výzvě "' + state.group.name + '"!' + String.fromCharCode(10,10) + '24 zábavných úkolů do Vánoc - společně to dáme! 💪' + String.fromCharCode(10,10) + '👉 Otevři: https://advent.ethicline.eu' + String.fromCharCode(10) + '📝 Zadej kód: ' + state.group.inviteCode + String.fromCharCode(10,10) + 'Těším se na tebe! 🎅'; }
    document.getElementById('btn-native-share').addEventListener('click', async () => {
      const shareData = { title: 'Adventní Kalendář - ' + state.group.name, text: getShareText(), url: 'https://advent.ethicline.eu' };
      if (navigator.share) { try { await navigator.share(shareData); } catch (e) { console.log('Share cancelled'); } }
      else { navigator.clipboard.writeText(getShareText()); document.getElementById('btn-native-share').textContent = '✓ Zkopírováno!'; setTimeout(() => { document.getElementById('btn-native-share').textContent = '📤 Sdílet'; }, 2000); }
    });
    document.getElementById('btn-copy-code').addEventListener('click', () => { navigator.clipboard.writeText(getShareText()); document.getElementById('btn-copy-code').textContent = '✓ Zkopírováno!'; setTimeout(() => { document.getElementById('btn-copy-code').textContent = '📋 Kopírovat pozvánku'; }, 2000); });
    document.getElementById('photo-view-close').addEventListener('click', () => { document.getElementById('photo-view-modal').classList.remove('active'); });
    document.getElementById('photo-view-modal').addEventListener('click', (e) => { if (e.target.id === 'photo-view-modal') document.getElementById('photo-view-modal').classList.remove('active'); });
    document.getElementById('photo-upload-area').addEventListener('click', () => { document.getElementById('photo-input').click(); });
    document.getElementById('photo-input').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (file) {
        state.selectedPhoto = file;
        const reader = new FileReader();
        reader.onload = (e) => { const area = document.getElementById('photo-upload-area'); area.innerHTML = '<img src="' + e.target.result + '" alt="Preview">'; area.classList.add('has-preview'); };
        reader.readAsDataURL(file);
      }
    });
    setInterval(() => { if (state.inviteCode && !document.hidden) refreshGroup(); }, 30000);
    init();
  </script>
</body>
</html>`;
