// 3D 보기 화면 설정. Supabase > Project Settings > API 의 값을 넣습니다 (설정 순서는 README.md).
// anon(공개) 키는 공개돼도 되는 값입니다. service_role 키는 절대 넣지 마세요.
window.VIEWER_CONFIG = {
	supabaseUrl: "",
	supabaseAnonKey: "",
	bucket: "models",
	models: [
		{ name: "AB300 레이저 어셈블리", file: "ab300-laser.glb" }
	]
};
