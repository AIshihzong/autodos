#!/bin/bash
# 给艺术家项目补齐开发环境，并让 Autodos 停了能自己起来。在“终端”里运行一次：
#   bash ~/projects/todos/setup-mac-env.sh
# 不需要管理员密码。做三件事：装 Java 21、让检查脚本用上已有的 Node 20、装一个看门程序。
# 撤销：rm -rf ~/Library/Java/JavaVirtualMachines/jdk-21*；rm -rf ~/.nvm；
#       launchctl bootout gui/$(id -u)/com.autodos.watchdog; rm ~/Library/LaunchAgents/com.autodos.watchdog.plist ~/.autodos-watchdog.sh
set -u
ok() { echo "  ✓ $*"; }
bad() { echo "  ✗ $*"; }
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

echo "1/3 Java 21（Eclipse Temurin，官方发布）"
if /usr/libexec/java_home -v 21 >/dev/null 2>&1; then
  ok "已经有 Java 21：$(/usr/libexec/java_home -v 21)"
else
  URL=""; INFO=$(curl -fsSL 'https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=aarch64&image_type=jdk&os=mac&vendor=eclipse')
  read -r URL SUM NAME < <(printf '%s' "$INFO" | /usr/bin/python3 -c 'import json,sys; p=json.load(sys.stdin)[0]["binary"]["package"]; print(p["link"], p["checksum"], p["name"])' 2>/dev/null)
  if [ -z "${URL:-}" ]; then bad "没拿到下载地址"; else
    curl -fsSL -o "$TMP/$NAME" "$URL" && echo "$SUM  $TMP/$NAME" | shasum -a 256 -c - >/dev/null || { bad "下载或校验失败"; URL=""; }
    if [ -n "$URL" ]; then
      mkdir -p ~/Library/Java/JavaVirtualMachines
      tar -xzf "$TMP/$NAME" -C ~/Library/Java/JavaVirtualMachines
      /usr/libexec/java_home -v 21 >/dev/null 2>&1 && ok "装好了：$(/usr/libexec/java_home -v 21)" || bad "解压了但系统没认出来"
    fi
  fi
fi

echo "2/3 Node 20（用机器上已有的那份，不另外下载 Node）"
NODE20="$HOME/.local/share/artistpad-toolchains/node20"
if [ ! -d ~/.nvm ]; then
  git clone -q --depth 1 --branch v0.40.3 https://github.com/nvm-sh/nvm.git ~/.nvm && ok "nvm 装在 ~/.nvm（没有改 shell 配置）" || bad "nvm 下载失败"
else ok "已经有 ~/.nvm"; fi
if [ -x "$NODE20/bin/node" ]; then
  V=$("$NODE20/bin/node" -v)
  mkdir -p ~/.nvm/versions/node
  [ -e ~/.nvm/versions/node/$V ] || ln -s "$NODE20" ~/.nvm/versions/node/$V
  (export NVM_DIR=~/.nvm; . ~/.nvm/nvm.sh >/dev/null 2>&1; nvm use 20 >/dev/null 2>&1 && ok "nvm 可以切到 $(node -v)") || bad "nvm 切不到 Node 20"
else bad "没找到 $NODE20/bin/node"; fi

echo "3/3 看门程序：Autodos 没在运行时，两分钟内把它拉起来"
cat > ~/.autodos-watchdog.sh <<'W'
#!/bin/bash
# 由 launchd 每两分钟运行一次。4747 上没有 Autodos 时，用平时的方式启动它。
# Autodos 自己更新时会有不到一分钟没人在听 4747，那时交给它自己的换班程序，不插手。
up() { /usr/sbin/lsof -nP -iTCP:4747 -sTCP:LISTEN >/dev/null 2>&1; }
switching() { /usr/bin/pgrep -f 'server/handover.js' >/dev/null 2>&1; }
up && exit 0
switching && exit 0
sleep 30
up && exit 0
switching && exit 0
if true; then
  echo "$(date '+%Y-%m-%d %H:%M:%S') watchdog: Autodos was not running, starting it" >> "$HOME/.autodos-server.log"
  nohup "$HOME/.autodos-start.sh" >/dev/null 2>&1 &
fi
W
chmod +x ~/.autodos-watchdog.sh
mkdir -p ~/Library/LaunchAgents
PL=~/Library/LaunchAgents/com.autodos.watchdog.plist
cat > "$PL" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.autodos.watchdog</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$HOME/.autodos-watchdog.sh</string></array>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>120</integer>
  <key>AbandonProcessGroup</key><true/>
</dict></plist>
P
launchctl bootout gui/$(id -u)/com.autodos.watchdog >/dev/null 2>&1
launchctl bootstrap gui/$(id -u) "$PL" 2>/dev/null || launchctl load "$PL"
launchctl print gui/$(id -u)/com.autodos.watchdog >/dev/null 2>&1 && ok "看门程序已启用（开机后也会自动运行）" || bad "看门程序没有启用"

echo
curl -sf -m 3 http://127.0.0.1:4747/api/state >/dev/null && echo "Autodos 正在运行。" || echo "Autodos 现在没在运行，看门程序会在两分钟内把它拉起来。"
echo "完成，可以关掉这个窗口。"
