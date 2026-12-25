import { MapilioViewer } from '@mapilio/viewer/react';
import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

function Street() {
  const viewer = useRef(null);
  const [image, setImage] = useState('7490662');
  const [playing, setPlaying] = useState(false);

  return (
    <>
      <MapilioViewer
        ref={viewer}
        className="street"
        image={image}
        onImage={(event) => setImage(event.image.id)}
        onPlayback={({ state }) => setPlaying(state === 'playing')}
      />
      <div className="bar">
        <button onClick={() => viewer.current.step('prev')}>Back</button>
        <button onClick={() => viewer.current.step('next')}>Forward</button>
        <button onClick={() => (playing ? viewer.current.pause() : viewer.current.play())}>{playing ? 'Pause' : 'Play'}</button>
        <p role="status">Image {image}</p>
      </div>
    </>
  );
}

createRoot(document.getElementById('root')).render(<Street />);
