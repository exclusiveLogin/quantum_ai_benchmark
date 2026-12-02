import { useEffect, useRef, useState } from 'react';
import { AppProvider, useAppContext, useTheme } from './context';
import { Header } from './components/Header';
import { Inspector } from './components/Inspector';
import { SceneCanvas } from './components/SceneCanvas';
import { Telemetry } from './components/Telemetry';
import { Dock } from './components/dock';
import { Loading } from './components/Loading';
import { createAudioEngine, type AudioEngine } from '../infrastructure/audioEngine';

function Console() {
  const { data, isLoading } = useAppContext();
  const { toggle: toggleTheme } = useTheme();

  const audioRef = useRef<AudioEngine | null>(null);
  const [audioOn, setAudioOn] = useState(false);

  useEffect(() => {
    audioRef.current = createAudioEngine();
  }, []);

  async function handleStart() {
    if (!audioRef.current) return;
    await audioRef.current.resume(); // resumes context + starts ambient drone
    setAudioOn(true);
  }

  function handleToggle() {
    if (!audioRef.current) return;
    if (audioOn) {
      audioRef.current.toggleAmbient();
      setAudioOn(false);
    } else {
      void handleStart();
    }
  }

  if (isLoading || !data) {
    return <Loading />;
  }

  return (
    <div className="app-grid">
      <Header onStart={handleStart} />
      <Inspector />
      <SceneCanvas />
      <Telemetry />
      <Dock onAudioToggle={handleToggle} audioOn={audioOn} />
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <Console />
    </AppProvider>
  );
}
