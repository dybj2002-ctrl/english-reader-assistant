// Windows 发布版不弹出额外控制台窗口
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    english_reader_lib::run()
}