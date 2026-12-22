//! Island waves: measures the PC's sound (Windows loopback). Nothing is recorded.
//! Runs only while the music plays and the island is on screen.
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use rustfft::{num_complex::Complex, FftPlanner};
use std::{
    collections::VecDeque,
    sync::{
        atomic::{AtomicBool, Ordering::SeqCst},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

const FFT: usize = 2048;
const BARS: usize = 22;
const MIN_DB: f32 = -85.0;
const MAX_DB: f32 = -22.0;

#[derive(Default)]
struct Shared {
    samples: VecDeque<f32>,
    fresh: bool,
    failed: bool,
}

pub struct Meter {
    active: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
    emit: Arc<dyn Fn(&[f32], f32) + Send + Sync>,
}

impl Meter {
    pub fn new(emit: impl Fn(&[f32], f32) + Send + Sync + 'static) -> Self {
        Self { active: Default::default(), running: Default::default(), emit: Arc::new(emit) }
    }

    pub fn set_active(&self, on: bool) {
        self.active.store(on, SeqCst);
        if !on || self.running.swap(true, SeqCst) {
            return;
        }
        let (active, running, emit) = (self.active.clone(), self.running.clone(), self.emit.clone());
        std::thread::spawn(move || loop {
            while active.load(SeqCst) {
                if capture(&active, &*emit).is_none() {
                    std::thread::sleep(Duration::from_secs(1)); // no device: try again
                }
            }
            running.store(false, SeqCst);
            // turned on again right at the end: keep going
            if !active.load(SeqCst) || running.swap(true, SeqCst) {
                break;
            }
        });
    }
}

fn default_device() -> Option<(cpal::Device, String)> {
    let device = cpal::default_host().default_output_device()?;
    let name = device.name().ok()?;
    Some((device, name))
}

fn build<T>(device: &cpal::Device, config: &cpal::StreamConfig, shared: Arc<Mutex<Shared>>) -> Option<cpal::Stream>
where
    T: cpal::SizedSample,
    f32: cpal::FromSample<T>,
{
    let channels = config.channels.max(1) as usize;
    let on_error = shared.clone();
    device.build_input_stream(
        config,
        move |data: &[T], _: &_| {
            let mut s = shared.lock().unwrap();
            for frame in data.chunks(channels) {
                let sum: f32 = frame.iter().map(|v| <f32 as cpal::FromSample<T>>::from_sample_(*v)).sum();
                s.samples.push_back(sum / channels as f32);
            }
            let extra = s.samples.len().saturating_sub(FFT);
            s.samples.drain(..extra);
            s.fresh = true;
        },
        move |_| on_error.lock().unwrap().failed = true,
        None,
    ).ok()
}

/// Returns Some when it worked (stopped or the output device changed).
fn capture(active: &AtomicBool, emit: &dyn Fn(&[f32], f32)) -> Option<()> {
    let (device, name) = default_device()?;
    let supported = device.default_output_config().ok()?;
    let config = supported.config();
    let shared = Arc::new(Mutex::new(Shared::default()));
    let stream = match supported.sample_format() {
        cpal::SampleFormat::F32 => build::<f32>(&device, &config, shared.clone())?,
        cpal::SampleFormat::I16 => build::<i16>(&device, &config, shared.clone())?,
        cpal::SampleFormat::I32 => build::<i32>(&device, &config, shared.clone())?,
        _ => return None,
    };
    stream.play().ok()?;

    let mut spectrum = Spectrum::new(config.sample_rate.0 as f32);
    let mut last_sound = Instant::now();
    let mut last_check = Instant::now();
    while active.load(SeqCst) {
        std::thread::sleep(Duration::from_millis(16));
        let window: Option<Vec<f32>> = {
            let mut s = shared.lock().unwrap();
            if s.failed {
                return None;
            }
            if std::mem::take(&mut s.fresh) {
                last_sound = Instant::now();
            } else if last_sound.elapsed() > Duration::from_millis(80) {
                s.samples.clear(); // Windows sends nothing during silence
            }
            (s.samples.len() == FFT).then(|| s.samples.iter().copied().collect())
        };
        let (bars, bass) = spectrum.measure(window.as_deref());
        emit(&bars, bass);
        if last_check.elapsed() > Duration::from_secs(2) {
            last_check = Instant::now();
            if default_device().map(|d| d.1).as_deref() != Some(&name) {
                return Some(()); // headphones plugged in, etc.
            }
        }
    }
    Some(())
}

struct Spectrum {
    fft: Arc<dyn rustfft::Fft<f32>>,
    hann: Vec<f32>,
    smooth: Vec<f32>,
    hz_per_bin: f32,
}

impl Spectrum {
    fn new(sample_rate: f32) -> Self {
        // Blackman window, the same one the browser's analyser uses
        let hann = (0..FFT).map(|i| {
            let x = i as f32 / FFT as f32 * std::f32::consts::TAU;
            0.42 - 0.5 * x.cos() + 0.08 * (2.0 * x).cos()
        }).collect();
        Self {
            fft: FftPlanner::new().plan_fft_forward(FFT),
            hann,
            smooth: vec![0.0; FFT / 2],
            hz_per_bin: sample_rate / FFT as f32,
        }
    }

    /// Level (0..1) of each bar and of the bass.
    fn measure(&mut self, samples: Option<&[f32]>) -> (Vec<f32>, f32) {
        match samples {
            Some(samples) => {
                let mut buf: Vec<Complex<f32>> = samples.iter().zip(&self.hann)
                    .map(|(s, w)| Complex::new(s * w, 0.0)).collect();
                self.fft.process(&mut buf);
                for (old, new) in self.smooth.iter_mut().zip(&buf) {
                    *old = *old * 0.2 + new.norm() / FFT as f32 * 0.8;
                }
            }
            None => self.smooth.iter_mut().for_each(|v| *v *= 0.2),
        }
        let (lo, hi) = (40.0f32, 12000.0f32);
        let edge = |i: usize| lo * (hi / lo).powf(i as f32 / BARS as f32) / self.hz_per_bin;
        let bars = (0..BARS).map(|i| {
            let from = (edge(i).floor() as usize).max(1);
            self.average(from, (edge(i + 1).ceil() as usize).max(from + 1))
        }).collect();
        let from = ((40.0 / self.hz_per_bin) as usize).max(1);
        let bass = self.average(from, ((150.0 / self.hz_per_bin).ceil() as usize).max(from + 1));
        (bars, bass)
    }

    fn average(&self, from: usize, to: usize) -> f32 {
        let to = to.min(self.smooth.len());
        let from = from.min(to - 1);
        let sum: f32 = self.smooth[from..to].iter()
            .map(|m| ((20.0 * m.max(1e-9).log10() - MIN_DB) / (MAX_DB - MIN_DB)).clamp(0.0, 1.0))
            .sum();
        sum / (to - from) as f32
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bass_tone_moves_the_bass() {
        let mut s = Spectrum::new(48000.0);
        let tone: Vec<f32> = (0..FFT).map(|i| (i as f32 * 80.0 * std::f32::consts::TAU / 48000.0).sin() * 0.5).collect();
        let (bars, bass) = s.measure(Some(&tone));
        assert_eq!(bars.len(), BARS);
        assert!(bass > 0.5 && bars[BARS - 1] < 0.1, "bass {bass} {bars:?}");
        for _ in 0..20 { s.measure(None); }
        assert!(s.measure(None).1 < 0.01);
    }
}
