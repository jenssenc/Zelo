#!/bin/bash
# Finder 双击入口；失败时保留终端诊断，原开发进程仍在前台处理 Ctrl+C。
script_dir="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)" || exit 1
"$script_dir/start-dev.sh" "$@"
code=$?
if [[ "$code" != 0 && -t 0 ]]; then
  printf '\n[Zelo] 启动退出（%s）。按回车关闭此入口。\n' "$code"
  IFS= read -r answer
fi
exit "$code"
