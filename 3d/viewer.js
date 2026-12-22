import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const $ = s => document.querySelector(s);
const CFG = window.VIEWER_CONFIG;

/* ---------- 화면 ---------- */
const view = $("#view");
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
view.append(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 0.001, 100);
const controls = new OrbitControls(camera, renderer.domElement);
const light = new THREE.DirectionalLight(0xffffff, 1.8);
light.position.set(1, 2, 3);
camera.add(light);
scene.add(camera, new THREE.HemisphereLight(0xffffff, 0x555566, 1.4));

const draw = () => renderer.render(scene, camera);
controls.addEventListener("change", draw);
new ResizeObserver(() => {
	const { clientWidth: w, clientHeight: h } = view;
	renderer.setSize(w, h);
	camera.aspect = w / h;
	camera.updateProjectionMatrix();
	draw();
}).observe(view);

/* ---------- 모델 ---------- */
let model = null, parts = [], selected = null, radius = 1;
const center = new THREE.Vector3();

function disposeModel() {
	if (!model) return;
	model.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
	scene.remove(model);
	model = null; parts = []; select(null);
}

async function show(buffer) {
	showModel((await new GLTFLoader().parseAsync(buffer, "")).scene);
}

function showModel(object) {
	disposeModel();
	model = object;
	scene.add(model);
	model.updateMatrixWorld(true);
	const box = new THREE.Box3().setFromObject(model);
	const size = box.getSize(new THREE.Vector3());
	box.getCenter(center);
	radius = size.length() / 2;

	const meshes = [];
	model.traverse(o => { if (o.isMesh) meshes.push(o); });
	parts = meshes.map((mesh, i) => {
		mesh.material = mesh.material.clone();
		mesh.material.side = THREE.DoubleSide;
		mesh.material.metalness = 0.2;
		mesh.material.roughness = 0.6;
		mesh.material.polygonOffset = true;
		mesh.material.polygonOffsetFactor = 1;
		const line = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 30),
			new THREE.LineBasicMaterial({ color: 0x1c2733 }));
		line.raycast = () => {};
		mesh.add(line);
		// 분해 방향: 전체 중심 → 부품 중심 (부모 좌표계로 바꿔 둠)
		const c = new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3());
		const inv = mesh.parent.matrixWorld.clone().invert();
		const dir = c.clone().add(c.clone().sub(center)).applyMatrix4(inv).sub(c.clone().applyMatrix4(inv));
		return { mesh, line, dir, home: mesh.position.clone(), color: mesh.material.color.clone(), i };
	});

	$("#info").textContent = `전체 크기 ${[size.x, size.y, size.z].map(v => (v * 1000).toFixed(0)).join(" × ")} mm · 부품 ${parts.length}개`;
	$("#info").dataset.base = $("#info").textContent;
	$("#info").hidden = $("#bar").hidden = false;
	$("#panel").hidden = true;
	$("#explode").value = 0;
	applyToggles();
	setView("iso");
}

const DIRS = { iso: [1, 0.8, 1], front: [0, 0, 1], side: [1, 0, 0], top: [0, 1, 0.0001] };
function setView(name) {
	const half = THREE.MathUtils.degToRad(camera.fov / 2);
	const dist = radius / Math.sin(Math.atan(Math.tan(half) * Math.min(1, camera.aspect))) * 1.05;
	camera.position.copy(center).addScaledVector(new THREE.Vector3(...DIRS[name]).normalize(), dist);
	camera.near = dist / 100;
	camera.far = dist * 20;
	camera.updateProjectionMatrix();
	controls.target.copy(center);
	controls.update();
	draw();
}

function applyToggles() {
	const edges = $("#edges").getAttribute("aria-pressed") === "true";
	const colors = $("#colors").getAttribute("aria-pressed") === "true";
	for (const p of parts) {
		p.line.visible = edges;
		if (colors) p.mesh.material.color.setHSL((p.i * 0.618) % 1, 0.55, 0.6);
		else p.mesh.material.color.copy(p.color);
	}
	draw();
}

function partName(mesh) {
	// GLB 구조: 부품(이름) > 형상(이름 없음/자동 이름)
	let o = mesh;
	while (o.parent && o.parent !== model && (!o.userData.name || o.parent.children.length === 1)) o = o.parent;
	return o.userData.name || o.name || "이름 없음";
}

function select(part) {
	selected?.mesh.material.emissive.set(0x000000);
	selected = part;
	selected?.mesh.material.emissive.set(0x884400);
	$("#hide").disabled = !selected;
	const info = $("#info");
	if (info.dataset.base) info.textContent = selected ? `선택: ${partName(selected.mesh)}` : info.dataset.base;
	draw();
}

// 끌어서 돌린 것은 빼고, 눌렀다 뗀 것만 선택으로 봄
let down = null;
renderer.domElement.addEventListener("pointerdown", e => down = [e.clientX, e.clientY]);
renderer.domElement.addEventListener("pointerup", e => {
	if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
	const r = renderer.domElement.getBoundingClientRect();
	const ray = new THREE.Raycaster();
	ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera);
	const hit = ray.intersectObjects(parts.filter(p => p.mesh.visible).map(p => p.mesh), false)[0];
	select(hit ? parts.find(p => p.mesh === hit.object) : null);
});

$("#bar").addEventListener("click", e => {
	const b = e.target.closest("button");
	if (!b) return;
	if (b.dataset.view) setView(b.dataset.view);
	else if (b.id === "edges" || b.id === "colors") {
		b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") !== "true");
		applyToggles();
	} else if (b.id === "hide" && selected) {
		selected.mesh.visible = false;
		select(null);
	} else if (b.id === "showAll") {
		parts.forEach(p => p.mesh.visible = true);
		draw();
	}
});
$("#explode").addEventListener("input", e => {
	const k = e.target.value / 100;
	parts.forEach(p => p.mesh.position.copy(p.home).addScaledVector(p.dir, k));
	draw();
});

/* ---------- 로그인·불러오기 ---------- */
function panel(title, msg = "") {
	$("#panel").hidden = false;
	$("#title").textContent = title;
	$("#msg").textContent = msg;
}

if (!CFG.supabaseUrl || !CFG.supabaseAnonKey) {
	panel("3D 파일 열기");
	$("#local").hidden = false;
	$("#file").addEventListener("change", async e => {
		const f = e.target.files[0];
		if (f) await show(await f.arrayBuffer()).catch(() => panel("3D 파일 열기", "파일을 읽지 못했습니다."));
	});
} else if (!window.supabase) {
	panel("연결할 수 없습니다", "로그인 모듈을 불러오지 못했습니다. 새로고침해 주세요.");
} else {
	const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
	const select_ = $("#models");
	CFG.models.forEach(m => select_.add(new Option(m.name, m.file)));
	let userId = null, request = 0;

	async function load() {
		const mine = ++request;
		disposeModel();
		$("#info").hidden = $("#bar").hidden = true;
		panel("모델을 불러오는 중…");
		const { data, error } = await sb.storage.from(CFG.bucket).download(select_.value);
		if (mine !== request) return;
		if (error) return panel("모델을 열 수 없습니다", "볼 수 있도록 허용된 계정인지 담당자에게 확인해 주세요.");
		const buffer = await data.arrayBuffer();
		if (mine !== request) return;
		await show(buffer).catch(() => panel("모델을 열 수 없습니다", "3D 파일 형식이 올바르지 않습니다."));
	}

	function enter(session) {
		const id = session?.user.id || null;
		$("#login").hidden = !!id;
		$("#logout").hidden = !id;
		select_.hidden = !id || CFG.models.length < 2;
		if (!id) {
			userId = null; request++;
			disposeModel();
			$("#info").hidden = $("#bar").hidden = true;
			return panel("로그인");
		}
		if (id !== userId) { userId = id; load(); }
	}

	$("#login").addEventListener("submit", async e => {
		e.preventDefault();
		$("#msg").textContent = "";
		const { error } = await sb.auth.signInWithPassword({ email: $("#email").value.trim(), password: $("#pw").value });
		if (error) $("#msg").textContent = /Invalid login/.test(error.message) ? "이메일이나 비밀번호가 맞지 않습니다." : error.message;
		else $("#pw").value = "";
	});
	$("#logout").addEventListener("click", () => sb.auth.signOut());
	select_.addEventListener("change", load);
	// 콜백 안에서 바로 Supabase 를 다시 부르면 멈출 수 있어 한 박자 늦춤
	sb.auth.onAuthStateChange((_event, session) => setTimeout(() => enter(session)));
}
