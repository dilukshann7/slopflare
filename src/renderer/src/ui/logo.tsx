/** A flare seen through fluted glass, as in the app icon. Drawn in the text colour, so it works on any background. */
export function Logo({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">
      <path d="M0 16L1.3 16L2.6 15.7L3.8 15.1L5.1 14.2L6.4 13L6.4 19L5.1 17.8L3.8 16.9L2.6 16.3L1.3 16L0 16ZM6.4 14.9L7.7 13.9L9 12.6L10.2 10.9L11.5 8.7L12.8 5.4L12.8 26.6L11.5 23.3L10.2 21.1L9 19.4L7.7 18.1L6.4 17.1ZM12.8 10.5L13.9 8.5L14.7 6.5L15.4 4.3L15.8 2.1L16 0L16.2 2.1L16.6 4.3L17.3 6.5L18.1 8.5L19.2 10.5L19.2 21.5L18.1 23.5L17.3 25.5L16.6 27.7L16.2 29.9L16 32L15.8 29.9L15.4 27.7L14.7 25.5L13.9 23.5L12.8 21.5ZM19.2 5.4L20.5 8.7L21.8 10.9L23 12.6L24.3 13.9L25.6 14.9L25.6 17.1L24.3 18.1L23 19.4L21.8 21.1L20.5 23.3L19.2 26.6ZM25.6 13L26.9 14.2L28.2 15.1L29.4 15.7L30.7 16L32 16L32 16L30.7 16L29.4 16.3L28.2 16.9L26.9 17.8L25.6 19Z" />
    </svg>
  );
}
