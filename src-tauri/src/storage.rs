use std::fs;
use std::path::Path;

pub fn read_text_file(path: &str) -> Result<String, String> {
    fs::read_to_string(path).map_err(|e| format!("Failed to read file '{}': {}", path, e))
}

pub fn write_text_file(path: &str, content: &str) -> Result<(), String> {
    if let Some(parent) = Path::new(path).parent() {
        if !parent.as_os_str().is_empty() {
            let _ = fs::create_dir_all(parent);
        }
    }
    fs::write(path, content).map_err(|e| format!("Failed to write file '{}': {}", path, e))
}

pub fn path_exists(path: &str) -> bool {
    Path::new(path).exists()
}
