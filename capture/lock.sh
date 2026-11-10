# capture/lock.sh — one capture run at a time. Sourced by watch-versions.sh and cycle.sh: two runs
# would share the client config dir and write the same samples.
#
#   take_lock <file>   0 = this run holds the lock; call release_lock on exit
#                      1 = another run holds it; 2 = someone has to look — LOCK_NOTE says which
#
# The file holds its owner's PID. A run that was killed (kill -9, reboot) leaves it behind; the
# next one sees that its owner is gone and takes the lock over. cycle.sh started by the watcher
# puts its own PID in for as long as it runs, so the lock holds even if only the watcher dies.
LOCK_FILE=""; LOCK_NOTE=""; LOCK_PARENT=""

lock_owner_alive() { [ -n "$1" ] && ps -p "$1" -o command= 2>/dev/null | grep -qE '(watch-versions|cycle)\.sh'; }
write_lock() { ( set -C; echo $$ > "$1" ) 2>/dev/null; }   # noclobber: fails when the file exists

take_lock() {
  local file=$1 owner
  if [ -d "$file" ]; then   # the lock used to be a directory, which does not say whose it is
    LOCK_NOTE="$file is a directory, left by an older version of this script: make sure no capture is running, then remove it (rmdir)"
    return 2
  fi
  if ! write_lock "$file"; then
    owner="$(cat "$file" 2>/dev/null)"
    if [ "$owner" = "$PPID" ]; then LOCK_PARENT="$owner"; echo $$ > "$file"
    elif lock_owner_alive "$owner"; then LOCK_NOTE="another capture run is in progress (pid $owner)"; return 1
    else
      rm -f "$file"
      write_lock "$file" || { LOCK_NOTE="another capture run has just started"; return 1; }
    fi
  fi
  LOCK_FILE="$file"
}

release_lock() {
  if [ -z "$LOCK_FILE" ] || [ "$(cat "$LOCK_FILE" 2>/dev/null)" != "$$" ]; then return 0; fi
  if [ -n "$LOCK_PARENT" ]; then echo "$LOCK_PARENT" > "$LOCK_FILE"; else rm -f "$LOCK_FILE"; fi
}
