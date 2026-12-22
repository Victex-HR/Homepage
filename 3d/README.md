# 3D 도면 보기

`https://victex-hr.github.io/Homepage/3d/` — 허용한 계정으로 로그인해야 3D 모델이 열립니다.
화면 코드만 공개 저장소에 있고, 3D 파일은 Supabase 비공개 저장공간에 둡니다.
**STEP·GLB 파일은 이 저장소에 커밋하지 마세요.**

## 처음 설정
1. Supabase 프로젝트를 만듭니다 (나라장터용 프로젝트가 있으면 그것을 써도 됩니다).
2. SQL Editor 에 `setup.sql` 을 붙여넣고 Run.
3. Storage > `models` 에 `ab300-laser.glb` 업로드.
4. Authentication > Users > **Add user** 로 볼 사람의 계정(이메일·비밀번호)을 만들고, `setup.sql` 아래쪽의 "볼 사람 추가" 문장을 실행.
5. `config.js` 에 Project URL 과 anon public 키를 넣고 배포.

설정 전에도 화면의 "내 컴퓨터의 GLB 파일 열기" 로 모델을 확인할 수 있습니다 (파일은 업로드되지 않습니다).

## 모델 추가·교체
```
pip install cascadio
python3 tools/step2glb.py 조립품.STEP 이름.glb
```
`models` 에 업로드하고, 새 모델이면 `config.js` 의 `models` 에 한 줄 추가합니다.

## 참고
- 허용한 사람은 3D 파일을 저장할 수 있습니다. 믿을 수 있는 사람만 추가하세요.
- 사람을 빼도 이미 받아 간 파일은 회수되지 않습니다.
- Supabase 무료 프로젝트는 일주일가량 사용이 없으면 일시 중지됩니다 (대시보드에서 다시 켜면 됩니다).
