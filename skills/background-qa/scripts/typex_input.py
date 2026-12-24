"""Post one Winit text event only to a verified TypeX test window on a hidden QA desktop."""
import ctypes as c
import json
import os
import re
import sys
from ctypes import wintypes as w

user = c.WinDLL("user32", use_last_error=True)
kernel = c.WinDLL("kernel32", use_last_error=True)


def bind(dll, name, result, *args):
    fn = getattr(dll, name)
    fn.argtypes, fn.restype = args, result
    return fn


def check(condition, reason):
    if not condition:
        raise ValueError(reason)


thread_pid = bind(user, "GetWindowThreadProcessId", w.DWORD, w.HWND, c.POINTER(w.DWORD))
open_desktop = bind(user, "OpenDesktopW", w.HANDLE, w.LPCWSTR, w.DWORD, w.BOOL, w.DWORD)
bind_worker = bind(user, "SetThreadDesktop", w.BOOL, w.HANDLE)
on_desktop = c.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
enumerate_windows = bind(user, "EnumDesktopWindows", w.BOOL, w.HANDLE, on_desktop, w.LPARAM)
object_info = bind(user, "GetUserObjectInformationW", w.BOOL, w.HANDLE, c.c_int,
                   w.LPVOID, w.DWORD, c.POINTER(w.DWORD))
input_desktop = bind(user, "OpenInputDesktop", w.HANDLE, w.DWORD, w.BOOL, w.DWORD)
close_desktop = bind(user, "CloseDesktop", w.BOOL, w.HANDLE)
get_class = bind(user, "GetClassNameW", c.c_int, w.HWND, w.LPWSTR, c.c_int)
get_title = bind(user, "GetWindowTextW", c.c_int, w.HWND, w.LPWSTR, c.c_int)
open_process = bind(kernel, "OpenProcess", w.HANDLE, w.DWORD, w.BOOL, w.DWORD)
image_name = bind(kernel, "QueryFullProcessImageNameW", w.BOOL, w.HANDLE, w.DWORD,
                  w.LPWSTR, c.POINTER(w.DWORD))
close_handle = bind(kernel, "CloseHandle", w.BOOL, w.HANDLE)
is_visible = bind(user, "IsWindowVisible", w.BOOL, w.HWND)
is_enabled = bind(user, "IsWindowEnabled", w.BOOL, w.HWND)
is_minimized = bind(user, "IsIconic", w.BOOL, w.HWND)
popup = bind(user, "GetLastActivePopup", w.HWND, w.HWND)
post = bind(user, "PostMessageW", w.BOOL, w.HWND, w.UINT, w.WPARAM, w.LPARAM)


def desktop_name(handle):
    name = c.create_unicode_buffer(256)
    check(handle and object_info(handle, 2, name, c.sizeof(name), None), "Unknown desktop")
    return name.value


def send(request):
    hwnd, pid, desk = request["window_id"], request["pid"], request["desktop"]
    title, exe, text = request["title"], request["exe"], request["text"]
    check(re.fullmatch(r"agentws-qa-[0-9a-f]{32}", desk), "Not a disposable QA desktop")
    check(re.fullmatch(r"QA-[0-9a-f]{32}\.md - TypeX", title), "Not a test document")
    check(os.path.basename(exe).lower() == "typex.exe" and os.path.isabs(exe), "Unexpected app")
    check(0 < hwnd <= 0xffffffff and 0 < pid <= 0xffffffff, "Invalid target")
    units = memoryview(text.encode("utf-16-le")).cast("H")
    check(0 < len(units) <= 500 and not re.search(r"[\x00-\x1f\x7f-\x9f]", text), "Invalid text")
    # Winit peeks at the next keyboard message. Prepare the entire sequence before posting.
    # VK_NONAME is not a printable key and does not synthesize an extra translated character.
    events = [(hwnd, 0x100, 0xfc, 1)]
    events.extend((hwnd, 0x102, unit, 1) for unit in units)
    events.append((hwnd, 0x101, 0xfc, 0xc0000001))
    proc = open_process(0x1000, False, pid)  # QUERY_LIMITED_INFORMATION
    check(proc, "Process missing")
    try:
        buf = c.create_unicode_buffer(1024)
        size = w.DWORD(len(buf))
        check(image_name(proc, 0, buf, c.byref(size)) and buf.value.lower() == exe.lower(),
              "Different process image")
        hidden = open_desktop(desk, 0, False, 0xc1)  # READOBJECTS | ENUMERATE | WRITEOBJECTS
        check(hidden, "Cannot inspect hidden QA desktop")
        try:
            check(desktop_name(hidden) == desk, "Desktop name mismatch")
            windows = []
            collect = on_desktop(lambda h, _: windows.append(h) is None)
            check(enumerate_windows(hidden, collect, 0) and hwnd in windows, "Not on test desktop")
            # Only this disposable helper thread joins the hidden desktop. No switch rights.
            check(bind_worker(hidden), "Worker cannot join test desktop")
        except Exception:
            close_desktop(hidden)
            raise
        # The worker exits immediately after dispatch and releases the attached desktop.
        owner = w.DWORD()
        tid = thread_pid(hwnd, c.byref(owner))
        check(tid and owner.value == pid, "Unexpected window owner")
        check(get_class(hwnd, buf, len(buf)) and buf.value == "Window Class", "Not the editor")
        check(get_title(hwnd, buf, len(buf)) and buf.value == title, "Document changed")
        active = input_desktop(0, False, 1)  # DESKTOP_READOBJECTS only
        try:
            check(desktop_name(active).lower() == "default", "Input desktop changed")
        finally:
            if active:
                close_desktop(active)
        check(is_visible(hwnd) and is_enabled(hwnd) and not is_minimized(hwnd) and popup(hwnd) == hwnd and
              thread_pid(hwnd, c.byref(owner)) == tid and owner.value == pid, "Window changed")
        for event in events:
            if not post(*event):
                raise c.WinError(c.get_last_error())
    finally:
        close_handle(proc)


if __name__ == "__main__":
    try:
        send(json.loads(sys.stdin.buffer.read(8192)))
    except Exception as exc:
        sys.exit(str(exc))
