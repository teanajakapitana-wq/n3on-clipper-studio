import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "out");
const PUBLIC_DIR = path.join(ROOT, "public");
const UPLOADS_DIR = path.join(PUBLIC_DIR, "uploads");
const PORT = Number(process.env.PORT || 4000);

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const jobs = new Map();

function makeJob(type, label) {
  const id = `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const job = {
    id,
    type,
    label,
    status: "running",
    logs: [],
    outputFile: null,
    error: null,
    createdAt: new Date().toISOString(),
  };
  jobs.set(id, job);
  return job;
}

function appendLog(job, line) {
  const clean = String(line).replace(/\r/g, "").trim();
  if (!clean) return;
  job.logs.push(clean);
  if (job.logs.length > 200) job.logs.shift();
}

function runProcess(cmd, args, job, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: ROOT,
      shell: process.platform === "win32",
      env: { ...process.env, HF_HUB_OFFLINE: "1", ...extraEnv },
    });
    let stdoutAll = "";
    child.stdout.on("data", (d) => {
      const text = d.toString();
      stdoutAll += text;
      text.split(/\r?\n/).forEach((l) => appendLog(job, l));
    });
    child.stderr.on("data", (d) => {
      d.toString().split(/\r?\n/).forEach((l) => appendLog(job, l));
    });
    child.on("close", (code) => {
      if (code === 0) resolve(stdoutAll);
      else reject(new Error(`${cmd} exited with code ${code}`));
    });
    child.on("error", reject);
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString();
      if (body.length > 2 * 1024 * 1024) reject(new Error("Payload too large"));
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store, no-cache, must-revalidate",
  });
  res.end(payload);
}

function listVideos() {
  if (!fs.existsSync(OUT_DIR)) return [];
  return fs
    .readdirSync(OUT_DIR)
    .filter((f) => f.toLowerCase().endsWith(".mp4"))
    .map((name) => {
      const stat = fs.statSync(path.join(OUT_DIR, name));
      const metaPath = path.join(OUT_DIR, name.replace(/\.mp4$/i, ".metadata.json"));
      let metadata = null;
      if (fs.existsSync(metaPath)) {
        try {
          metadata = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
        } catch {
          metadata = null;
        }
      }
      return {
        name,
        url: `/videos/${encodeURIComponent(name)}`,
        sizeBytes: stat.size,
        sizeMB: (stat.size / (1024 * 1024)).toFixed(2),
        updatedAt: stat.mtime.toISOString(),
        metadata,
      };
    })
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

function streamVideo(req, res, filename) {
  const safe = path.basename(filename);
  const filePath = path.join(OUT_DIR, safe);
  if (!fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end("Video not found");
    return;
  }
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const range = req.headers.range;
  if (range) {
    const parts = range.replace(/bytes=/, "").split("-");
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${fileSize}`,
      "Accept-Ranges": "bytes",
      "Content-Length": chunkSize,
      "Content-Type": "video/mp4",
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      "Content-Length": fileSize,
      "Content-Type": "video/mp4",
    });
    fs.createReadStream(filePath).pipe(res);
  }
}

async function detectOllamaModel() {
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 1200);
    const res = await fetch("http://127.0.0.1:11434/api/tags", { signal: controller.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    const data = await res.json();
    const first = data?.models?.[0]?.name || null;
    return first;
  } catch {
    return null;
  }
}

function buildOfflineBlueprint(topic, style, language) {
  const cleanTopic = topic.trim();
  const upperTopic = cleanTopic.toUpperCase().slice(0, 32);

  if (language === "en") {
    const templates = {
      tutorial: {
        hookTitle: `MASTER ${upperTopic}`,
        badge: "N3ON // 3-STEP GUIDE",
        script: `Stop overcomplicating ${cleanTopic}. Most people waste hours doing it the hard way when three simple steps get you ninety percent of the results. Step one, strip away every distraction and focus on one clear outcome for ${cleanTopic}. Step two, build a repeatable daily system you can run in under fifteen minutes. Step three, measure your output every single week and cut whatever does not move the needle. Simple systems always beat random motivation. Save this short right now and apply step one today.`,
      },
      facts: {
        hookTitle: `THE TRUTH ABOUT ${upperTopic}`,
        badge: "N3ON // FAST INSIGHT",
        script: `Here is something almost nobody tells you about ${cleanTopic}. Everyone chases the newest shortcut, yet the top one percent win because they master the boring fundamentals first. When you look closely at ${cleanTopic}, speed does not come from working harder, it comes from removing friction before you even start. Once you fix the bottleneck, your output doubles with half the stress. Most people will scroll past this and stay stuck. Save this video right now so you remember the exact shift.`,
      },
      mistakes: {
        hookTitle: `STOP THIS ${upperTopic} MISTAKE`,
        badge: "N3ON // WARNING",
        script: `If your results with ${cleanTopic} feel stuck, you are probably making this one classic mistake. You are trying to perfect everything on day one instead of shipping fast and iterating. In ${cleanTopic}, real progress only happens when you test in the real world, spot what breaks, and tighten one variable at a time. Drop perfectionism, set a twenty minute timer, and finish one small win today. Save this video so you never fall into the same trap again.`,
      },
      mindset: {
        hookTitle: `LEVEL UP ${upperTopic}`,
        badge: "N3ON // OPERATOR MINDSET",
        script: `Nobody is coming to fix your ${cleanTopic} for you, and that is actually the best news you will hear today. The moment you take full ownership of ${cleanTopic}, every excuse disappears and your execution speed explodes. You do not need perfect tools or ten hours of free time. You only need thirty focused minutes a day stacked consistently for ninety days. Start small, stay ruthless with your focus, and watch the gap widen. Save this reminder and get to work today.`,
      },
    };
    return templates[style] || templates.tutorial;
  }

  const templatesId = {
    tutorial: {
      hookTitle: `KUASAI ${upperTopic}`,
      badge: "N3ON // 3 LANGKAH CEPAT",
      script: `Stop bikin ribet urusan ${cleanTopic}. Banyak orang buang waktu berjam-jam pakai cara lama, padahal cukup tiga langkah simpel buat dapat hasil maksimal. Pertama, tentukan satu target spesifik untuk ${cleanTopic} biar fokus kamu nggak pecah. Kedua, bikin sistem harian yang bisa kamu jalankan konsisten dalam lima belas menit saja. Ketiga, evaluasi hasilnya tiap minggu dan langsung buang bagian yang nggak berdampak. Sistem simpel selalu menang lawan niat sesaat. Simpan video ini sekarang dan langsung praktik langkah pertama hari ini.`,
    },
    facts: {
      hookTitle: `FAKTA ${upperTopic}`,
      badge: "N3ON // INSIGHT CEPAT",
      script: `Ada satu hal soal ${cleanTopic} yang jarang banget dibahas orang. Kebanyakan orang sibuk cari jalan pintas, padahal hasil besar justru datang dari fondasi sederhana yang dikerjakan konsisten. Kalau kamu bedah ${cleanTopic} lebih dekat, kecepatan bukan datang dari kerja lebih keras, tapi dari memotong hambatan sejak awal. Begitu satu hambatan utama beres, produktivitas kamu langsung naik dua kali lipat tanpa stres berlebihan. Simpan video ini sekarang biar nggak lupa prinsip pentingnya.`,
    },
    mistakes: {
      hookTitle: `KESALAHAN ${upperTopic}`,
      badge: "N3ON // JANGAN ULANGI",
      script: `Kalau hasil kamu di ${cleanTopic} masih jalan di tempat, besar kemungkinan kamu kena satu kesalahan klasik ini. Kamu terlalu sibuk mengejar sempurna di hari pertama sampai akhirnya nggak pernah mulai eksekusi. Di ${cleanTopic}, kemajuan nyata cuma terjadi saat kamu berani rilis versi pertama, lihat mana yang kurang, lalu perbaiki satu per satu. Buang perfeksionisme, pasang timer dua puluh menit, dan selesaikan satu langkah nyata hari ini. Simpan video ini biar nggak jatuh di lubang yang sama.`,
    },
    mindset: {
      hookTitle: `UPGRADE ${upperTopic}`,
      badge: "N3ON // OPERATOR MINDSET",
      script: `Nggak ada yang bakal membereskan ${cleanTopic} buat kamu, dan justru itu kabar terbaik hari ini. Begitu kamu pegang kendali penuh atas ${cleanTopic}, semua alasan hilang dan kecepatan eksekusi kamu langsung melonjak. Kamu nggak butuh alat sempurna atau waktu luang sepuluh jam sehari. Cukup tiga puluh menit fokus penuh setiap hari yang ditumpuk konsisten selama sembilan puluh hari. Mulai kecil, jaga fokus, dan lihat perbedaannya. Simpan pengingat ini dan langsung gas hari ini.`,
    },
  };
  return templatesId[style] || templatesId.tutorial;
}

function buildMetadata(topic, style, language, hookTitle = "") {
  const clean = (topic || hookTitle || "AI Video Automation").trim();
  const slugWords = clean
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .slice(0, 4);
  const dynamicTags = slugWords.map((w) => `#${w}`);

  if (language === "en") {
    const styleTags = {
      tutorial: ["#tutorial", "#tips", "#howto", "#productivity"],
      facts: ["#facts", "#didyouknow", "#insights", "#mindblown"],
      mistakes: ["#mistakes", "#warning", "#growth", "#advice"],
      mindset: ["#mindset", "#discipline", "#selfimprovement", "#motivation"],
    };
    const tags = Array.from(new Set([...dynamicTags, ...(styleTags[style] || styleTags.tutorial), "#shorts", "#reels", "#tiktok", "#fyp"]));
    return {
      title: hookTitle || `${clean} — Quick 35s Breakdown`,
      description: `${clean}\n\nWatch till the end for the exact takeaway you can apply today. Save this video so you don't lose it, and drop a comment on what topic we should break down next!`,
      hashtags: tags.join(" "),
    };
  }

  const styleTagsId = {
    tutorial: ["#tutorial", "#tips", "#caracepat", "#produktivitas"],
    facts: ["#fakta", "#faktamenarik", "#edukasi", "#wawasan"],
    mistakes: ["#kesalahanpemula", "#tipsbisnis", "#belajar", "#penting"],
    mindset: ["#mindset", "#motivasi", "#pengembangandiri", "#disiplin"],
  };
  const tags = Array.from(new Set([...dynamicTags, ...(styleTagsId[style] || styleTagsId.tutorial), "#shorts", "#reelsindonesia", "#tiktokindonesia", "#fyp"]));
  return {
    title: hookTitle || `${clean} (Wajib Tahu!)`,
    description: `${clean}\n\nTonton sampai habis biar nggak ketinggalan poin pentingnya. Simpan video ini biar gampang dicoba nanti, dan tulis di komentar topik apa lagi yang mau kita bahas!`,
    hashtags: tags.join(" "),
  };
}

async function handleGenerateScript(req, res) {
  const body = await readJsonBody(req);
  const topic = String(body.topic || "").trim();
  const style = String(body.style || "tutorial");
  const language = String(body.language || "id");
  if (!topic) return sendJson(res, 400, { error: "Isi topiknya dulu, Operator." });

  const ollamaModel = await detectOllamaModel();
  if (ollamaModel) {
    try {
      const langName = language === "en" ? "English" : "Bahasa Indonesia (natural, conversational, punchy)";
      const prompt = `Write a 35-second vertical short video narration script about: "${topic}".
Style: ${style}. Language: ${langName}.
Length: strictly 80 to 95 words, plain spoken sentences without emojis, markdown, bullet points, or stage directions.
Return ONLY valid JSON with keys: "hookTitle" (3-5 uppercase words), "badge" (short uppercase tag like "N3ON // AI TIPS"), "script" (the narration text), "metaTitle" (catchy social media title), "metaDescription" (2 short engaging sentences with CTA), and "metaHashtags" (8-10 relevant space-separated hashtags).`;

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 25000);
      const oRes = await fetch("http://127.0.0.1:11434/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: ollamaModel, prompt, stream: false, format: "json" }),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (oRes.ok) {
        const oData = await oRes.json();
        const parsed = JSON.parse(oData.response);
        if (parsed.script) {
          const fallbackMeta = buildMetadata(topic, style, language, parsed.hookTitle);
          return sendJson(res, 200, {
            engine: `Ollama Local (${ollamaModel})`,
            hookTitle: String(parsed.hookTitle || topic.toUpperCase()).slice(0, 42),
            badge: String(parsed.badge || "N3ON // LOCAL AI").slice(0, 32),
            script: String(parsed.script).trim(),
            metadata: {
              title: String(parsed.metaTitle || fallbackMeta.title).trim(),
              description: String(parsed.metaDescription || fallbackMeta.description).trim(),
              hashtags: String(parsed.metaHashtags || fallbackMeta.hashtags).trim(),
            },
          });
        }
      }
    } catch {
      // Fall back cleanly to built-in offline blueprint
    }
  }

  const bp = buildOfflineBlueprint(topic, style, language);
  const metadata = buildMetadata(topic, style, language, bp.hookTitle);
  return sendJson(res, 200, {
    engine: "Offline Blueprint Engine (0ms, no internet)",
    ...bp,
    metadata,
  });
}

async function handleUploadVo(req, res, urlObj) {
  const rawName = path.basename(urlObj.searchParams.get("filename") || `vo_${Date.now()}.mp3`);
  const safeName = `vo_${Date.now().toString(36)}_${rawName.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  const voPath = path.join(UPLOADS_DIR, safeName);
  await new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(voPath);
    req.pipe(ws);
    ws.on("finish", resolve);
    ws.on("error", reject);
  });
  return sendJson(res, 200, { voFile: safeName, originalName: rawName });
}

async function handleUploadBg(req, res, urlObj) {
  const rawName = path.basename(urlObj.searchParams.get("filename") || `bg_${Date.now()}.jpg`);
  const safeName = `bg_${Date.now().toString(36)}_${rawName.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  const bgPath = path.join(UPLOADS_DIR, safeName);
  await new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(bgPath);
    req.pipe(ws);
    ws.on("finish", resolve);
    ws.on("error", reject);
  });
  return sendJson(res, 200, { bgImage: `uploads/${safeName}`, originalName: rawName });
}

async function handleGenerate(req, res) {
  const body = await readJsonBody(req);
  const script = String(body.script || "").trim();
  const voFile = body.voFile ? path.basename(String(body.voFile)) : "";
  const voFullPath = voFile ? path.join(UPLOADS_DIR, voFile) : "";
  const hasExternalVo = Boolean(voFullPath && fs.existsSync(voFullPath));

  if (!script && !hasExternalVo) {
    return sendJson(res, 400, { error: "Isi skrip atau upload file VO dulu, Operator." });
  }

  const hookTitle = String(body.hookTitle || "AUTO SHORT 100% LOKAL").trim();
  const badge = String(body.badge || "N3ON // AI VIDEO PIPELINE").trim();
  const accentColor = String(body.accentColor || "#38bdf8").trim();
  const bgImage = String(body.bgImage || "").trim();
  const speed = Number(body.speed || 0.78);
  const ambientStyle = String(body.ambientStyle || "warm-pad");
  const ambientVol = Number(body.ambientVol || 1.2);
  const language = String(body.language || "id");
  const narrator = String(body.narrator || "id-news");
  const fallbackMeta = buildMetadata(body.topic || hookTitle, body.style || "tutorial", language, hookTitle);
  const metadata = {
    title: String(body.metaTitle || fallbackMeta.title).trim(),
    description: String(body.metaDescription || fallbackMeta.description).trim(),
    hashtags: String(body.metaHashtags || fallbackMeta.hashtags).trim(),
  };

  const job = makeJob("generate", hookTitle);
  sendJson(res, 202, { jobId: job.id });

  (async () => {
    try {
      const jobsDir = path.join(PUBLIC_DIR, "jobs");
      fs.mkdirSync(jobsDir, { recursive: true });
      const scriptPath = path.join(jobsDir, `${job.id}-script.txt`);
      fs.writeFileSync(scriptPath, script, "utf-8");

      const pyArgs = [
        "scripts/generate_job.py",
        "--script-file", scriptPath,
        "--narrator", narrator,
        "--speed", String(speed),
        "--ambient-style", ambientStyle,
        "--ambient-vol", String(ambientVol),
        "--job-id", job.id,
        "--language", language,
      ];
      if (hasExternalVo) {
        pyArgs.push("--vo-file", voFullPath);
      }

      const out = await runProcess("python", pyArgs, job);
      const metaLine = out.split(/\r?\n/).find((l) => l.startsWith("JOB_META:"));
      if (!metaLine) throw new Error("Missing JOB_META from generate_job.py");
      const meta = JSON.parse(metaLine.slice("JOB_META:".length));

      const outFileName = `short-${job.id}.mp4`;
      const propsPath = path.join(PUBLIC_DIR, "jobs", `${job.id}-props.json`);
      fs.writeFileSync(
        propsPath,
        JSON.stringify({
          audioFile: meta.audioFile,
          captionsFile: meta.captionsFile,
          accentColor,
          hookTitle,
          badge,
          bgImage,
          keyPoints: meta.keyPoints || [],
          durationInFrames: meta.durationInFrames,
        }),
        "utf-8"
      );

      appendLog(job, `[4/4] Rendering Remotion Short35 (${meta.durationInFrames} frames) -> out/${outFileName}...`);
      await runProcess(
        "npx",
        ["remotion", "render", "Short35", `out/${outFileName}`, `--props=${propsPath}`],
        job
      );

      fs.writeFileSync(
        path.join(OUT_DIR, outFileName.replace(/\.mp4$/i, ".metadata.json")),
        JSON.stringify(metadata, null, 2),
        "utf-8"
      );

      job.status = "done";
      job.outputFile = `/videos/${encodeURIComponent(outFileName)}`;
      job.metadata = metadata;
      appendLog(job, `DONE: out/${outFileName}`);
    } catch (err) {
      job.status = "error";
      job.error = err instanceof Error ? err.message : String(err);
      appendLog(job, `ERROR: ${job.error}`);
    }
  })();
}

async function handleClipUpload(req, res, urlObj) {
  const filename = path.basename(urlObj.searchParams.get("filename") || `upload_${Date.now()}.mp4`);
  const start = urlObj.searchParams.get("start") || "";
  const duration = urlObj.searchParams.get("duration") || "";
  const title = urlObj.searchParams.get("title") || "Auto-Caption Clip";
  const badge = urlObj.searchParams.get("badge") || "N3ON CLIPPER STUDIO";
  const accentColor = urlObj.searchParams.get("accentColor") || "#38bdf8";
  const format = urlObj.searchParams.get("format") === "landscape" ? "ClipperLandscape" : "ClipperShort";
  const language = urlObj.searchParams.get("language") || "auto";

  const job = makeJob("clip", title);
  const uploadPath = path.join(UPLOADS_DIR, `${job.id}-${filename}`);

  await new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(uploadPath);
    req.pipe(ws);
    ws.on("finish", resolve);
    ws.on("error", reject);
  });

  sendJson(res, 202, { jobId: job.id });

  (async () => {
    try {
      const clipArgs = ["scripts/clip.py", uploadPath, "--model", "base", "--device", "cpu", "--compute-type", "int8"];
      if (start) clipArgs.push("--start", start);
      if (duration) clipArgs.push("--duration", duration);
      if (language !== "auto") clipArgs.push("--language", language);

      appendLog(job, "[1/2] Cutting clip & extracting Whisper captions...");
      await runProcess("python", clipArgs, job);

      const meta = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, "clip-meta.json"), "utf-8"));
      const outFileName = `clip-${job.id}.mp4`;
      const propsPath = path.join(PUBLIC_DIR, "jobs", `${job.id}-clip-props.json`);
      fs.mkdirSync(path.dirname(propsPath), { recursive: true });
      fs.writeFileSync(
        propsPath,
        JSON.stringify({
          title,
          badge,
          videoFile: meta.isVideo ? meta.mediaFile : "",
          audioFile: meta.isVideo ? "sample.wav" : meta.mediaFile,
          captionsFile: "captions.json",
          accentColor,
          durationInFrames: meta.durationInFrames,
        }),
        "utf-8"
      );

      appendLog(job, `[2/2] Rendering ${format} (${meta.durationInFrames} frames) -> out/${outFileName}...`);
      await runProcess(
        "npx",
        ["remotion", "render", format, `out/${outFileName}`, `--props=${propsPath}`],
        job
      );

      job.status = "done";
      job.outputFile = `/videos/${encodeURIComponent(outFileName)}`;
      appendLog(job, `DONE: out/${outFileName}`);
    } catch (err) {
      job.status = "error";
      job.error = err instanceof Error ? err.message : String(err);
      appendLog(job, `ERROR: ${job.error}`);
    }
  })();
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url || "/", `http://localhost:${PORT}`);
    const pathname = urlObj.pathname;

    if (req.method === "GET" && pathname === "/") {
      const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf-8");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }

    if (req.method === "GET" && pathname === "/api/health") {
      const ollamaModel = await detectOllamaModel();
      return sendJson(res, 200, { ok: true, videos: listVideos().length, ollamaModel });
    }

    if (req.method === "POST" && pathname === "/api/script") {
      return await handleGenerateScript(req, res);
    }

    if (req.method === "GET" && pathname === "/api/videos") {
      return sendJson(res, 200, { videos: listVideos() });
    }

    if (req.method === "DELETE" && pathname === "/api/videos") {
      let deleted = 0;
      if (fs.existsSync(OUT_DIR)) {
        for (const f of fs.readdirSync(OUT_DIR)) {
          if (f.toLowerCase().endsWith(".mp4") || f.toLowerCase().endsWith(".metadata.json")) {
            fs.unlinkSync(path.join(OUT_DIR, f));
            if (f.toLowerCase().endsWith(".mp4")) deleted++;
          }
        }
      }
      return sendJson(res, 200, { ok: true, deleted });
    }

    if (req.method === "DELETE" && pathname.startsWith("/api/videos/")) {
      const safe = path.basename(decodeURIComponent(pathname.slice("/api/videos/".length)));
      const target = path.join(OUT_DIR, safe);
      if (fs.existsSync(target) && safe.toLowerCase().endsWith(".mp4")) {
        fs.unlinkSync(target);
        const metaTarget = path.join(OUT_DIR, safe.replace(/\.mp4$/i, ".metadata.json"));
        if (fs.existsSync(metaTarget)) fs.unlinkSync(metaTarget);
        return sendJson(res, 200, { ok: true, deleted: safe });
      }
      return sendJson(res, 404, { error: "Video not found" });
    }

    if (req.method === "POST" && pathname === "/api/upload-vo") {
      return await handleUploadVo(req, res, urlObj);
    }

    if (req.method === "POST" && pathname === "/api/upload-bg") {
      return await handleUploadBg(req, res, urlObj);
    }

    if (req.method === "GET" && pathname.startsWith("/videos/")) {
      const filename = decodeURIComponent(pathname.slice("/videos/".length));
      return streamVideo(req, res, filename);
    }

    if (req.method === "GET" && pathname.startsWith("/api/jobs/")) {
      const id = pathname.slice("/api/jobs/".length);
      const job = jobs.get(id);
      if (!job) return sendJson(res, 404, { error: "Job not found" });
      return sendJson(res, 200, job);
    }

    if (req.method === "POST" && pathname === "/api/generate") {
      return await handleGenerate(req, res);
    }

    if (req.method === "POST" && pathname === "/api/clip") {
      return await handleClipUpload(req, res, urlObj);
    }

    res.writeHead(404);
    res.end("Not found");
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`N3ON Short Studio App running at http://localhost:${PORT}`);
});
