//! Una pestaña: su shell en una ConPTY, su emulacion (grilla, historial, imagenes) y lo que la
//! ventana recuerda de ella (seleccion, busqueda, enlace bajo el mouse, resaltado, mensaje de
//! salida). Las de atras siguen leyendo la salida de su shell; solo la activa se dibuja.
//!
//! El nombre de la pestaña es la carpeta donde esta la shell (OSC 7 / OSC 9;9), como en
//! Ethereon: cambia cuando la shell se queda un rato en otra carpeta, asi pasar de largo por
//! varias no la hace parpadear.

use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::UI::WindowsAndMessaging::PostMessageW;

use alacritty_terminal::grid::Dimensions;

use crate::config::Palette;
use crate::emu::{Emu, Listener, Shared, Size};
use crate::pty;
use crate::view::ViewState;

/// Lo que tarda el nombre en seguir a la carpeta (el valor por defecto de Ethereon).
const FOLDER_DELAY: Duration = Duration::from_secs(15);

pub struct Session {
    /// Identifica a la pestaña en los mensajes de sus hilos (no cambia al cerrar otras).
    pub id: usize,
    pub shell: pty::Shell,
    pub emu: Arc<Mutex<Emu>>,
    pub shared: Arc<Shared>,
    pub pty: pty::Pty,
    pub wake: Arc<AtomicBool>,
    pub v: ViewState,
    pub exited: Option<u32>,
    pub scrollbar_until: Option<std::time::Instant>,
    /// Nombre de la pestaña.
    pub label: String,
    /// Ultima carpeta que aviso la shell y desde cuando.
    seen: Option<(String, Instant)>,
    /// La shell ya aviso alguna carpeta (la primera vale enseguida: es donde la dejo su perfil).
    reported: bool,
    /// El splash, para armarlo de nuevo si la ventana cambia de tamaño antes de usar la pestaña.
    pub splash: Option<Arc<crate::splash::Redo>>,
    /// Sube con cada cambio de tamaño: un splash que termina de armarse tarde no pisa uno mas nuevo.
    splash_gen: Arc<AtomicU64>,
    /// Para avisarle a la ventana que hay algo nuevo que dibujar (como con la salida de la shell).
    poke: (Target, u32),
}

/// El nombre de la carpeta: lo ultimo de la ruta, o la unidad ("C:") si es la raiz.
pub fn folder_name(path: &str) -> String {
    let p = path.trim_end_matches(['\\', '/']);
    let last = p.rsplit(['\\', '/']).next().unwrap_or("");
    if !last.is_empty() {
        last.to_string()
    } else if !p.is_empty() {
        p.to_string()
    } else {
        "/".to_string()
    }
}

fn hwnd_of(h: isize) -> HWND {
    HWND(h as *mut _)
}

/// A que ventana avisan los hilos de la shell. La primera pestaña se abre antes que la ventana
/// (para que la shell arranque en paralelo): hasta que la ventana existe, los avisos se guardan.
#[derive(Clone)]
pub struct Target(Arc<(AtomicIsize, Mutex<Vec<(u32, WPARAM, LPARAM)>>)>);

impl Target {
    pub fn new(hwnd: HWND) -> Self {
        Self(Arc::new((AtomicIsize::new(hwnd.0 as isize), Mutex::new(Vec::new()))))
    }

    /// Para una ventana que todavia no existe.
    pub fn later() -> Self {
        Self::new(HWND(std::ptr::null_mut()))
    }

    pub fn post(&self, msg: u32, w: WPARAM, l: LPARAM) {
        let mut missed = self.0 .1.lock().unwrap();
        let h = self.0 .0.load(Ordering::Acquire);
        if h == 0 {
            missed.push((msg, w, l));
        } else {
            drop(missed);
            unsafe {
                let _ = PostMessageW(Some(hwnd_of(h)), msg, w, l);
            }
        }
    }

    /// La ventana ya existe: se le mandan los avisos que llegaron antes.
    pub fn set(&self, hwnd: HWND) {
        let mut missed = self.0 .1.lock().unwrap();
        self.0 .0.store(hwnd.0 as isize, Ordering::Release);
        for (m, w, l) in missed.drain(..) {
            unsafe {
                let _ = PostMessageW(Some(hwnd), m, w, l);
            }
        }
    }
}

impl Session {
    /// Abre la shell en `cwd` (o en la carpeta del usuario) con una grilla de `cols` x `rows`.
    /// La salida avisa a la ventana con `wake_msg` (wparam = id) y el fin de la shell con
    /// `exit_msg` (wparam = codigo, lparam = id). `pre`: bytes que entran en la grilla antes que
    /// la shell (el splash de la primera pestaña; ConPTY hereda el cursor, debajo de el). La
    /// consola se abre en otro hilo: esto vuelve enseguida.
    #[allow(clippy::too_many_arguments)]
    pub fn spawn(id: usize, shell: pty::Shell, cwd: Option<&Path>, cols: usize, rows: usize, palette: Palette, v: ViewState, target: Target, wake_msg: u32, exit_msg: u32, pre: Option<pty::Pre>) -> Result<Session, String> {
        let shared = Arc::new(Shared::new(palette));
        let (tx, rx) = std::sync::mpsc::channel();
        let emu = Arc::new(Mutex::new(Emu::new(cols, rows, Listener { tx: tx.clone(), shared: shared.clone() })));
        let wake = Arc::new(AtomicBool::new(false));
        let (t1, t2, t3) = (target.clone(), target.clone(), target);
        let w1 = wake.clone();
        let pty = pty::spawn(
            &shell,
            cwd,
            cols as u16,
            rows as u16,
            emu.clone(),
            tx,
            rx,
            pty::Wake {
                output: Box::new(move || {
                    if !w1.swap(true, Ordering::AcqRel) {
                        t1.post(wake_msg, WPARAM(id), LPARAM(0));
                    }
                }),
                exit: Box::new(move |code| t2.post(exit_msg, WPARAM(code as usize), LPARAM(id as isize))),
            },
            pre,
        );
        // Como Ethereon: la pestaña nace con el nombre de la carpeta donde arranca.
        let start = cwd.filter(|d| d.is_dir()).map(|d| d.to_string_lossy().into_owned()).or_else(|| std::env::var("USERPROFILE").ok());
        let label = match (&start, shell.name.as_str()) {
            (_, "wsl") => "~".to_string(),
            (Some(d), _) => folder_name(d),
            (None, _) => "This PC".to_string(),
        };
        let seen = start.map(|d| (d, Instant::now().checked_sub(FOLDER_DELAY).unwrap_or_else(Instant::now)));
        Ok(Session { id, shell, emu, shared, pty, wake, v, exited: None, scrollbar_until: None, label, reported: false, seen, splash: None, splash_gen: Arc::new(AtomicU64::new(0)), poke: (t3, wake_msg) })
    }

    /// La grilla y la ConPTY con otro tamaño. Si la pestaña no se uso y el splash sigue ahi, se borra
    /// antes (en blanco, sus filas se acomodan igual que las de ConPTY, que nunca lo tuvo) y se arma
    /// de nuevo para el tamaño nuevo (`relayout`).
    pub fn resize(&mut self, cols: usize, rows: usize) {
        {
            let mut emu = self.emu.lock().unwrap();
            if self.splash.is_some() && !emu.used && emu.splash_size.is_some() {
                if let Some(end) = emu.splash_end() {
                    emu.clear_splash(end);
                    emu.splash_size = Some((0, 0));
                }
            }
            emu.term.resize(Size { cols, rows });
        }
        self.pty.resize(cols as u16, rows as u16);
        self.relayout();
    }

    /// Si el splash esta armado para otro tamaño que el de la grilla, lo arma de nuevo en otro hilo,
    /// en las filas de arriba del prompt (el prompt queda donde esta: ConPTY lo tiene ahi). Se llama
    /// al cambiar el tamaño y cada tanto (la ventana pudo cambiar mientras se armaba el primero).
    pub fn relayout(&mut self) {
        let Some(redo) = self.splash.clone() else { return };
        let (cols, rows, end) = {
            let mut emu = self.emu.lock().unwrap();
            let Some(was) = emu.splash_size else { return };
            let end = emu.splash_end();
            if emu.used || end.is_none() {
                // Ya se uso, o el splash se fue (se borro la pantalla): queda como esta.
                self.splash = None;
                return;
            }
            let (cols, rows) = (emu.term.columns(), emu.term.screen_lines());
            if was == (cols, rows) {
                return;
            }
            emu.splash_size = Some((cols, rows));
            (cols, rows, end.unwrap_or(0))
        };
        let gen = self.splash_gen.fetch_add(1, Ordering::AcqRel) + 1;
        let (emu, last, poke, wake) = (self.emu.clone(), self.splash_gen.clone(), self.poke.clone(), self.wake.clone());
        let id = self.id;
        let _ = std::thread::Builder::new().name("splash-again".into()).spawn(move || {
            // Mientras se arrastra el borde llegan muchos: se arma el del ultimo.
            std::thread::sleep(Duration::from_millis(150));
            if last.load(Ordering::Acquire) != gen || end < 1 {
                return;
            }
            let Some(bytes) = redo.bytes(cols.min(u16::MAX as usize) as u16, (end + 1) as u16) else { return };
            let mut e = emu.lock().unwrap();
            if last.load(Ordering::Acquire) != gen || e.used || e.splash_end() != Some(end) || (e.term.columns(), e.term.screen_lines()) != (cols, rows) {
                return;
            }
            e.put_splash(end, &bytes, (cols, rows));
            drop(e);
            if !wake.swap(true, Ordering::AcqRel) {
                poke.0.post(poke.1, WPARAM(id), LPARAM(0));
            }
        });
    }

    /// Carpeta actual de la shell, si la aviso.
    pub fn cwd(&self) -> Option<String> {
        self.emu.lock().unwrap().cwd.clone()
    }

    /// Mira si la shell cambio de carpeta y, si ya se quedo ahi el rato, renombra la pestaña.
    /// Devuelve si cambio el nombre.
    pub fn update_label(&mut self) -> bool {
        let Some(cwd) = self.cwd() else { return false };
        let now = Instant::now();
        match &self.seen {
            Some((p, _)) if *p == cwd => {}
            _ if !self.reported => self.seen = Some((cwd.clone(), now.checked_sub(FOLDER_DELAY).unwrap_or(now))),
            _ => self.seen = Some((cwd.clone(), now)),
        }
        self.reported = true;
        let (path, since) = self.seen.as_ref().unwrap();
        if now.duration_since(*since) < FOLDER_DELAY {
            return false;
        }
        let name = folder_name(path);
        if name == self.label {
            return false;
        }
        self.label = name;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::folder_name;

    #[test]
    fn folder_names() {
        assert_eq!(folder_name(r"C:\Users\Martin\Desktop"), "Desktop");
        assert_eq!(folder_name(r"C:\Users\Martin\Desktop\"), "Desktop");
        assert_eq!(folder_name("C:\\"), "C:");
        assert_eq!(folder_name("/home/martin"), "martin");
        assert_eq!(folder_name("/"), "/");
    }
}
