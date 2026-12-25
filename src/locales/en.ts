// The English texts, and with them the list of keys every other language has to fill.
//
// {name} is a placeholder: keep it as it is, anywhere in the text. Parts of a sentence start in lower case,
// because they are joined with commas.

export const en = {
  'Viewer.Label': 'Street-level photo',
  'Viewer.Controls': 'Viewer controls',
  'Viewer.Start': 'Start viewer',

  // Buttons, and the same actions in the list of keys.
  'Action.RotateLeft': 'Turn left',
  'Action.RotateRight': 'Turn right',
  'Action.TiltUp': 'Look up',
  'Action.TiltDown': 'Look down',
  'Action.ZoomIn': 'Zoom in',
  'Action.ZoomOut': 'Zoom out',
  'Action.Reset': 'Reset view',
  'Action.StepForward': 'Go forward',
  'Action.StepBack': 'Go back',
  'Action.Next': 'Next photo',
  'Action.Prev': 'Previous photo',
  'Action.TogglePlay': 'Play or pause',
  'Action.Help': 'Keyboard shortcuts',
  'Action.Escape': 'Close or exit full screen',

  'Control.North': 'Turn to north',
  'Control.Play': 'Play',
  'Control.Pause': 'Pause',
  'Control.Sequence': 'Sequence',
  'Control.Scrubber': 'Place in sequence',
  'Control.Dates': 'More dates',
  'Control.Rail': 'Capture dates',
  'Control.More': 'More',
  'Control.Look': 'Look around',
  'Control.Zoom': 'Zoom',
  'Control.Detections': 'Detected objects',
  'Control.Speed': 'Speed',
  'Control.Hd': 'HD photos',
  'Control.Quality': 'Photo quality',
  'Quality.Auto': 'Auto',
  'Control.Motion': 'Follow device movement',
  'Control.Fullscreen': 'Full screen',
  'Control.ExitFullscreen': 'Exit full screen',
  'Control.Share': 'Share',
  'Control.CopyLink': 'Copy link',
  'Control.Report': 'Report photo',
  'Control.Blur': 'Blur a face or plate',
  'Control.Close': 'Close',
  'Control.Retry': 'Try again',

  // Marking a face or a number plate that can still be recognised.
  'Blur.Draw': 'Draw a box around the face or number plate',
  'Blur.Tap': 'Tap the face or number plate',
  'Blur.Keys': 'Arrow keys move the box, with Shift they change its size. Delete removes it.',
  'Blur.Full': 'Ten boxes at most. Send them first.',
  'Blur.Face': 'Face',
  'Blur.Plate': 'Number plate',
  'Blur.Add': 'Add a box',
  'Blur.Remove': 'Remove',
  'Blur.Removed': 'Box removed',
  'Blur.Send': 'Send',
  'Blur.Sending': 'Sending',
  'Blur.Sent': 'Sent. The photo will be checked.',
  'Blur.Failed': 'Could not be sent. Try again.',

  // Names of the marks on the ground.
  'Go.Forward': 'Go forward, {distance}',
  'Go.Back': 'Go back, {distance}',
  'Go.Left': 'Go left, {distance}',
  'Go.Right': 'Go right, {distance}',
  'Go.None': 'No photo here',

  'Direction.N': 'north',
  'Direction.NE': 'north-east',
  'Direction.E': 'east',
  'Direction.SE': 'south-east',
  'Direction.S': 'south',
  'Direction.SW': 'south-west',
  'Direction.W': 'west',
  'Direction.NW': 'north-west',

  // Facts about a photo, joined into descriptions and announcements.
  'Photo.Taken': 'taken {date}',
  'Photo.Facing': 'facing {direction}',
  'Photo.Place': 'longitude {lng}, latitude {lat}',
  'Photo.Position': 'photo {position} of {count}',

  'Status.Loading': 'Loading photo',
  'Status.Moved': 'Moved {distance} {direction}',
  'Status.Playing': 'Playback started',
  'Status.Paused': 'Playback stopped',
  'Status.End': 'End of coverage',
  'Status.Copied': 'Link copied',
  'Status.Static': 'Only a still photo can be shown here',
  'Status.Empty': 'No photo selected',

  // The error codes each text stands for are on the right.
  'Error.NotFound': 'This photo is not available', // image_not_found, image_unavailable, invalid_id
  'Error.Image': 'The photo could not be loaded', // image_timeout, image_decode_failed
  'Error.Network': 'No connection to the photo service', // provider_error, network, timeout
  'Error.Busy': 'Too many requests, try again in a minute', // rate_limited
  'Error.Blocked': 'The browser blocks photos from this network', // local_network_blocked
  'Error.NoneNear': 'No photo near {place}', // no_image_near
  'Error.Unsupported': 'Not available here', // unsupported

  'Hint.Wheel': 'Use {key} + scroll to zoom',
  'Hint.Touch': 'Use two fingers to look around',
  'Hint.NewTab': 'opens in a new tab',
  'Hint.HdOff': 'Slow connection, HD is off',
  'Hint.HdOn': 'HD is on again',

  'Key.ArrowLeft': 'Left arrow',
  'Key.ArrowRight': 'Right arrow',
  'Key.ArrowUp': 'Up arrow',
  'Key.ArrowDown': 'Down arrow',
  'Key.PageUp': 'Page up',
  'Key.PageDown': 'Page down',
  'Key.Home': 'Home',
  'Key.Space': 'Space',
  'Key.Escape': 'Esc',
  'Key.Shift': 'Shift',
  'Key.Control': 'Ctrl',
};

export default en;
