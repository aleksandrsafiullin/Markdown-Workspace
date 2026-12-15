import { useEffect, useRef } from "react";

/**
 * Inject validated custom CSS via a `<style>` element's textContent.
 * Never uses dangerouslySetInnerHTML.
 */
export function CustomPreviewStyle({ css }: { readonly css: string }) {
  const ref = useRef<HTMLStyleElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    el.textContent = css;
    return () => {
      el.textContent = "";
    };
  }, [css]);

  return <style ref={ref} id="mw-preview-custom-css" data-preview-custom-css="" />;
}
