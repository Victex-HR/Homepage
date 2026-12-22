import { PDFDocument, degrees } from "pdf-lib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import * as worker from "pdfjs-dist/legacy/build/pdf.worker.mjs";

globalThis.pdfjsWorker = worker;   // file:// 에서는 별도 워커를 못 띄우므로 화면 쪽에서 처리

const $ = s => document.querySelector(s);
const ASSETS = JSON.parse($("#assets").textContent);
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
class CMaps { async fetch({ name }) { return { cMapData: unb64(ASSETS.cmaps[name + ".bcmap"]), isCompressed: true }; } }
class Fonts { async fetch({ filename }) { return unb64(ASSETS.fonts[filename]); } }

let pages = [];      // { src, index, turn, marks, selected }
const history = [];
let busy = false, lastClicked = null;

const say = text => $("#msg").textContent = text;
const snapshot = () => { history.push(pages.map(p => ({ ...p, marks: [...p.marks] }))); if (history.length > 50) history.shift(); };

/* ---------- 파일 넣기 ---------- */
async function openSource(bytes, name) {
	const lib = await PDFDocument.load(bytes);   // 암호가 걸린 문서는 여기서 거절됨
	const view = await pdfjs.getDocument({ data: bytes.slice(), CMapReaderFactory: CMaps, StandardFontDataFactory: Fonts,
		cMapUrl: "cmaps/", standardFontDataUrl: "fonts/", useWorkerFetch: false, isEvalSupported: false }).promise;
	return { name, lib, view };
}

async function imageToPdf(bytes, isPng) {
	const doc = await PDFDocument.create();
	const img = await (isPng ? doc.embedPng(bytes) : doc.embedJpg(bytes));
	// A4 안에 비율을 지켜 맞춤
	const [w, h] = img.width > img.height ? [842, 595] : [595, 842];
	const k = Math.min(w / img.width, h / img.height);
	doc.addPage([w, h]).drawImage(img, { x: (w - img.width * k) / 2, y: (h - img.height * k) / 2, width: img.width * k, height: img.height * k });
	return doc.save();
}

async function addFiles(list) {
	if (busy || !list.length) return;
	busy = true;
	const failed = [];
	snapshot();
	for (const file of list) {
		say(`${file.name} 여는 중…`);
		try {
			let bytes = new Uint8Array(await file.arrayBuffer());
			if (/\.(png|jpe?g)$/i.test(file.name)) bytes = await imageToPdf(bytes, /\.png$/i.test(file.name));
			const src = await openSource(bytes, file.name);
			for (let i = 0; i < src.view.numPages; i++) pages.push({ src, index: i, turn: 0, marks: [], selected: false });
		} catch (e) {
			console.warn(e);
			failed.push(file.name + (/encrypt/i.test(e.message) ? " (암호 문서)" : ""));
		}
	}
	busy = false;
	render();
	say(failed.length ? `열지 못한 파일: ${failed.join(", ")}` : `총 ${pages.length}쪽. 끌어서 순서를 바꾸고, 두 번 눌러 편집합니다.`);
}

/* ---------- 쪽 그리기 ---------- */
async function pageView(p) {
	const page = await p.src.view.getPage(p.index + 1);
	return { page, rotation: (page.rotate + p.turn + 360) % 360 };
}

async function drawPage(canvas, p, scale) {
	const { page, rotation } = await pageView(p);
	const viewport = page.getViewport({ scale, rotation });
	canvas.width = Math.round(viewport.width);
	canvas.height = Math.round(viewport.height);
	await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
	return viewport;
}

// 표시(글자·가리기·선·그림)는 화면에 보이는 쪽 기준의 pt 좌표로 저장
function paintMarks(g, marks, scale) {
	g.save();
	g.scale(scale, scale);
	for (const m of marks) {
		if (m.type === "box") { g.fillStyle = "#fff"; g.fillRect(m.x, m.y, m.w, m.h); }
		else if (m.type === "image") g.drawImage(m.image, m.x, m.y, m.w, m.h);
		else if (m.type === "text") {
			g.fillStyle = m.color;
			g.font = `${m.size}px "Malgun Gothic", "Noto Sans KR", sans-serif`;
			g.textBaseline = "top";
			m.text.split("\n").forEach((row, i) => g.fillText(row, m.x, m.y + i * m.size * 1.3));
		} else {
			g.strokeStyle = m.color;
			g.globalAlpha = m.type === "mark" ? 0.35 : 1;
			g.lineWidth = m.width;
			g.lineCap = g.lineJoin = "round";
			g.beginPath();
			m.points.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
			if (m.points.length === 1) g.lineTo(m.points[0][0] + 0.1, m.points[0][1]);
			g.stroke();
			g.globalAlpha = 1;
		}
	}
	g.restore();
}

/* ---------- 목록 ---------- */
const thumbs = new WeakMap();
let queue = Promise.resolve();

function thumbnail(p) {
	const key = `${p.turn}|${p.marks.length}`;
	let t = thumbs.get(p);
	if (t?.key === key) return t.canvas;
	const canvas = document.createElement("canvas");
	thumbs.set(p, { key, canvas });
	queue = queue.then(async () => {
		const { page, rotation } = await pageView(p);
		const size = page.getViewport({ scale: 1, rotation });
		const scale = 190 / Math.max(size.width, size.height);
		await drawPage(canvas, p, scale * 1.5);
		paintMarks(canvas.getContext("2d"), p.marks, scale * 1.5);
	}).catch(e => console.warn(e));
	return canvas;
}

function render() {
	$("#pages").replaceChildren(...pages.map((p, i) => {
		const el = document.createElement("div");
		el.className = "page" + (p.selected ? " sel" : "");
		el.draggable = true;
		const box = document.createElement("div");
		box.className = "thumb";
		box.append(thumbnail(p));
		const name = document.createElement("small");
		name.textContent = `${i + 1}. ${p.src.name} (${p.index + 1}쪽)`;
		name.title = name.textContent;
		const edit = document.createElement("button");
		edit.type = "button";
		edit.textContent = "편집";
		edit.onclick = e => { e.stopPropagation(); openEditor(p, i); };
		el.append(box, name, edit);
		el.onclick = e => {
			if (e.shiftKey && lastClicked !== null) {
				for (let k = Math.min(i, lastClicked); k <= Math.max(i, lastClicked); k++) pages[k].selected = true;
			} else p.selected = !p.selected;
			lastClicked = i;
			render();
		};
		el.ondblclick = () => openEditor(p, i);
		el.ondragstart = e => e.dataTransfer.setData("text/page", i);
		el.ondrop = e => {
			const from = e.dataTransfer.getData("text/page");
			if (from === "") return;
			e.preventDefault();
			e.stopPropagation();
			snapshot();
			// 선택한 쪽을 끌면 선택한 것 전체를 함께 옮김
			const moving = pages[from].selected ? pages.filter(x => x.selected) : [pages[from]];
			const after = +from < i;
			if (moving.includes(p)) return;
			pages = pages.filter(x => !moving.includes(x));
			pages.splice(pages.indexOf(p) + (after ? 1 : 0), 0, ...moving);
			render();
		};
		return el;
	}));
	const selected = pages.filter(p => p.selected).length;
	document.querySelectorAll(".need").forEach(b => b.disabled = !selected);
	$("#save").disabled = !pages.length;
	$("#undo").disabled = !history.length;
	$("#empty").hidden = pages.length > 0;
}

/* ---------- 저장 ---------- */
const DPI_SCALE = 200 / 72;
const MAX_PIXELS = 16e6;

async function canvasBytes(canvas, type) {
	const blob = await new Promise(r => canvas.toBlob(r, type, 0.92));
	return new Uint8Array(await blob.arrayBuffer());
}

async function build(list, flatten) {
	const out = await PDFDocument.create();
	const copies = new Map();
	for (const src of new Set(list.map(p => p.src))) {
		const mine = list.filter(p => p.src === src);
		const copied = await out.copyPages(src.lib, mine.map(p => p.index));
		mine.forEach((p, i) => copies.set(p, copied[i]));
	}
	for (const [n, p] of list.entries()) {
		say(`저장 중… ${n + 1} / ${list.length}`);
		const { page: view, rotation } = await pageView(p);
		const size = view.getViewport({ scale: 1, rotation });
		const scale = Math.min(DPI_SCALE, Math.sqrt(MAX_PIXELS / (size.width * size.height)));
		const canvas = document.createElement("canvas");

		if (flatten && p.marks.some(m => m.type === "box")) {
			// 가린 쪽은 통째로 그림으로 바꿔 아래 내용이 파일에 남지 않게 함
			await drawPage(canvas, p, scale);
			paintMarks(canvas.getContext("2d"), p.marks, scale);
			const img = await out.embedJpg(await canvasBytes(canvas, "image/jpeg"));
			out.addPage([size.width, size.height]).drawImage(img, { x: 0, y: 0, width: size.width, height: size.height });
			continue;
		}
		const page = out.addPage(copies.get(p));
		page.setRotation(degrees(rotation));
		if (!p.marks.length) continue;
		canvas.width = Math.round(size.width * scale);
		canvas.height = Math.round(size.height * scale);
		paintMarks(canvas.getContext("2d"), p.marks, scale);
		const img = await out.embedPng(await canvasBytes(canvas, "image/png"));
		const { x, y, width: w, height: h } = page.getCropBox();
		const place = {
			0: { x, y, width: w, height: h },
			90: { x: x + w, y, width: h, height: w },
			180: { x: x + w, y: y + h, width: w, height: h },
			270: { x, y: y + h, width: h, height: w }
		}[rotation];
		page.drawImage(img, { ...place, rotate: degrees(rotation) });
	}
	return out.save();
}

async function save(list, name) {
	if (busy || !list.length) return;
	const boxed = list.some(p => p.marks.some(m => m.type === "box"));
	const flatten = !boxed || confirm("가린 쪽이 있습니다.\n\n[확인] 그 쪽을 그림으로 바꿔 가린 내용을 완전히 없앱니다. (권장)\n[취소] 흰 상자만 덮습니다. 아래 내용은 파일에 남아 꺼낼 수 있습니다.");
	busy = true;
	try {
		const url = URL.createObjectURL(new Blob([await build(list, flatten)], { type: "application/pdf" }));
		const a = Object.assign(document.createElement("a"), { href: url, download: name });
		a.click();
		setTimeout(() => URL.revokeObjectURL(url), 60000);
		say(`${name} 을(를) 저장했습니다 (${list.length}쪽). 원본 파일은 바뀌지 않습니다.`);
	} catch (e) {
		console.error(e);
		say("저장하지 못했습니다: " + e.message);
	}
	busy = false;
}

/* ---------- 쪽 편집 ---------- */
let editing = null, tool = "text", zoom = 1, drawing = null, stampImage = null;
const ink = $("#ink");

function redraw() {
	const g = ink.getContext("2d");
	g.clearRect(0, 0, ink.width, ink.height);
	paintMarks(g, drawing ? [...editing.marks, drawing] : editing.marks, zoom);
}

async function openEditor(p, i) {
	if (busy) return;
	editing = p;
	snapshot();
	$("#pageTitle").textContent = `${i + 1}쪽 편집`;
	$("#editor").showModal();
	const { page, rotation } = await pageView(p);
	const size = page.getViewport({ scale: 1, rotation });
	zoom = Math.min(2.5, Math.max(0.6, ($("#stage").clientWidth - 40) / size.width));
	await drawPage($("#base"), p, zoom);
	ink.width = $("#base").width;
	ink.height = $("#base").height;
	redraw();
}

const point = e => {
	const r = ink.getBoundingClientRect();
	return [(e.clientX - r.left) * (ink.width / r.width) / zoom, (e.clientY - r.top) * (ink.height / r.height) / zoom];
};

ink.addEventListener("pointerdown", e => {
	if (e.button) return;
	const [x, y] = point(e), color = $("#color").value, size = Math.max(4, +$("#size").value || 12);
	if (tool === "text") {
		const text = $("#textIn").value;
		if (!text.trim()) return $("#textIn").focus();
		editing.marks.push({ type: "text", x, y, text, size, color });
		return redraw();
	}
	if (tool === "image") {
		if (!stampImage) return $("#stamp").click();
		const w = size * 6, h = w * stampImage.height / stampImage.width;
		editing.marks.push({ type: "image", image: stampImage, x: x - w / 2, y: y - h / 2, w, h });
		return redraw();
	}
	ink.setPointerCapture(e.pointerId);
	drawing = tool === "box" ? { type: "box", x, y, w: 0, h: 0, x0: x, y0: y }
		: tool === "pen" ? { type: "pen", color, width: Math.max(1, size / 8), points: [[x, y]] }
		: { type: "mark", color: color === "#000000" ? "#ffe100" : color, width: size * 1.2, points: [[x, y]] };
	redraw();
});
ink.addEventListener("pointermove", e => {
	if (!drawing) return;
	const [x, y] = point(e);
	if (drawing.type === "box") Object.assign(drawing, { x: Math.min(x, drawing.x0), y: Math.min(y, drawing.y0), w: Math.abs(x - drawing.x0), h: Math.abs(y - drawing.y0) });
	else drawing.points.push([x, y]);
	redraw();
});
const finish = () => {
	if (!drawing) return;
	if (drawing.type !== "box" || (drawing.w > 1 && drawing.h > 1)) editing.marks.push(drawing);
	drawing = null;
	redraw();
};
ink.addEventListener("pointerup", finish);
ink.addEventListener("pointercancel", finish);

$("#editor").addEventListener("click", e => {
	const t = e.target.closest("[data-tool]");
	if (!t) return;
	tool = t.dataset.tool;
	document.querySelectorAll("[data-tool]").forEach(b => b.setAttribute("aria-pressed", b === t));
	if (tool === "image") $("#stamp").click();
});
$("#stamp").addEventListener("change", async e => {
	const file = e.target.files[0];
	e.target.value = "";
	if (file) stampImage = await createImageBitmap(file);
});
$("#markUndo").addEventListener("click", () => { editing.marks.pop(); redraw(); });
$("#done").addEventListener("click", () => $("#editor").close());
$("#editor").addEventListener("close", () => {
	// 바뀐 것이 없으면 되돌리기 기록을 남기지 않음
	const before = history.at(-1)?.[pages.indexOf(editing)];
	if (before && before.marks.length === editing.marks.length && before.marks.every((m, i) => m === editing.marks[i])) history.pop();
	render();
});

/* ---------- 버튼 ---------- */
$("#add").addEventListener("click", () => $("#files").click());
$("#files").addEventListener("change", e => { addFiles([...e.target.files]); e.target.value = ""; });
addEventListener("dragover", e => e.preventDefault());
addEventListener("drop", e => { e.preventDefault(); addFiles([...e.dataTransfer.files]); });
$("#all").addEventListener("click", () => {
	const on = !pages.every(p => p.selected);
	pages.forEach(p => p.selected = on);
	render();
});
document.querySelectorAll("[data-turn]").forEach(b => b.addEventListener("click", () => {
	snapshot();
	pages = pages.map(p => {
		if (!p.selected) return p;
		// 돌리면 넣어 둔 표시의 좌표가 어긋나므로 함께 돌림
		if (p.marks.length) { say("표시를 넣은 쪽은 돌릴 수 없습니다. 먼저 돌린 뒤 편집하세요."); return p; }
		return { ...p, turn: (p.turn + +b.dataset.turn + 360) % 360 };
	});
	render();
}));
$("#del").addEventListener("click", () => { snapshot(); pages = pages.filter(p => !p.selected); render(); say(`삭제했습니다. 남은 쪽: ${pages.length}`); });
$("#undo").addEventListener("click", () => { if (history.length) { pages = history.pop(); render(); } });
$("#save").addEventListener("click", () => save(pages, "편집본.pdf"));
$("#extract").addEventListener("click", () => save(pages.filter(p => p.selected), "선택한_쪽.pdf"));
$("#licenseBtn").addEventListener("click", () => $("#license").showModal());
addEventListener("beforeunload", e => { if (pages.length) e.preventDefault(); });
render();
