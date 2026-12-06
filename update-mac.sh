#!/bin/bash
# 一次性：把这台 Mac 上的 Autodos 换成最新版并重启，打开“自己保持最新”，让艺术家项目读取新配置。
# 之后新版本由 Autodos 自己装，这个脚本不用再跑。用法：bash ~/projects/todos/update-mac.sh
set -u
cd "$(dirname "$0")" || exit 1
PORT=4747
API=http://127.0.0.1:$PORT/api
J='content-type: application/json'
up() { curl -sf -m 3 "$API/state" >/dev/null; }

echo "1/5 取最新版本"
git pull --ff-only origin main || { echo "没取到新版本，什么都没动。"; exit 1; }

echo "2/5 构建"
(cd app && npm run build) || { echo "构建失败。正在运行的旧版本没有动。"; exit 1; }

echo "3/5 重启 Autodos"
pid=$(lsof -ti "tcp:$PORT" -sTCP:LISTEN 2>/dev/null)
[ -n "$pid" ] && kill $pid && sleep 2
if [ -x "$HOME/.autodos-start.sh" ]; then
  nohup "$HOME/.autodos-start.sh" >/dev/null 2>&1 &
else
  (cd app && nohup npm start >>"$HOME/.autodos-server.log" 2>&1 &)
fi
for i in $(seq 1 40); do up && break; sleep 1; done
up || { echo "Autodos 没有起来，日志在 ~/.autodos-server.log"; exit 1; }

echo "4/5 打开自动更新，读取艺术家项目的新配置"
curl -s -X PATCH "$API/settings" -H "$J" -d '{"selfUpdate":true}' >/dev/null
find_project='let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s).projects.find(p=>(p.path||"").endsWith("/artist-crew"));if(p)console.log(p.id+" "+(p.configStale?"stale":"same"))})'
id=""
# 新配置在艺术家仓库的基线分支上，Autodos 每两分钟看一次；等它看到再读取，最多等四分钟。
for i in $(seq 1 48); do
  set -- $(curl -s -m 5 "$API/state" | node -e "$find_project")
  id="${1:-}"
  [ "${2:-}" = "stale" ] && break
  sleep 5
done
if [ -z "$id" ]; then
  echo "没找到艺术家项目，跳过这一步。"
else
  curl -s -X POST "$API/projects/$id/load-config" -H "$J" -d '{}' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log(r.error?"读取配置失败："+r.error:"已读取："+(r.applied||[]).join("、")+((r.warnings||[]).length?"\n提醒："+r.warnings.join("；"):""))})'
  echo "5/5 团队简报"
  curl -s -X POST "$API/projects/$id/report" -H "$J" -d '{}' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log(r.text||r.error||s)})'
fi
echo "完成。以后新版本由 Autodos 自己装。"
