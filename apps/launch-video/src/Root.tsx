import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/600.css";
import { Composition } from "remotion";
import { LaunchVideo } from "./LaunchVideo";
import { VIDEO } from "./theme";

export function RemotionRoot() {
  return (
    <Composition
      id="OpenContextLaunch"
      component={LaunchVideo}
      durationInFrames={1860}
      fps={VIDEO.fps}
      width={VIDEO.width}
      height={VIDEO.height}
    />
  );
}
