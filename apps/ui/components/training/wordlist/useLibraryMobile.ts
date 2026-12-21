import { useEffect, useState } from "react";

export function useLibraryMobile() {
  const [mobile,setMobile] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 700px)");
    const sync = () => setMobile(media.matches);
    sync();
    media.addEventListener("change",sync);
    return () => media.removeEventListener("change",sync);
  }, []);
  return mobile;
}
