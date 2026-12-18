/** N with its diagonal cut in the middle. Same path as scripts/make-assets.mjs. */
export function Mark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M5.6 3h5l2.2 6.6-3.3 1L3.9 21H0zM18.4 21h-5l-2.2-6.6 3.3-1L20.1 3H24z" />
    </svg>
  );
}

/** NOMIRO set in slanted strokes drawn for this site, 106 x 20. */
export function Wordmark({ height = 20 }: { height?: number }) {
  return (
    <svg height={height} width={(height * 112) / 20} viewBox="0 0 112 20" fill="currentColor" role="img" aria-label="NOMIRO">
      <g transform="skewX(-14) translate(4.4 0)">
        <path d="M0 18.5V1.5h5.1l5 9.6V1.5H15v17h-5L5 8.8v9.7z" />
        <path fillRule="evenodd" d="M23.6 1.2h4.8c4 0 6.4 2.3 6.4 6.2v5.2c0 3.9-2.4 6.2-6.4 6.2h-4.8c-4 0-6.4-2.3-6.4-6.2V7.4c0-3.9 2.4-6.2 6.4-6.2zm.7 4.2c-1.5 0-2.1.6-2.1 2v5.2c0 1.4.6 2 2.1 2h3.4c1.5 0 2.1-.6 2.1-2V7.4c0-1.4-.6-2-2.1-2z" />
        <path d="M37 18.5V1.5h6.3l3 9.2 3-9.2h6.3v17h-4.8V7.4l-3.2 9.5h-2.6l-3.2-9.5v11.1z" />
        <path d="M58 1.5h5v17h-5z" />
        <path fillRule="evenodd" d="M65.500 18.500V1.500h10.600c3.600 0 5.700 1.900 5.700 5.300 0 2.400-1 4-2.900 4.800l3.400 6.900h-5.500l-3-6.300h-3.400v6.300zm4.900-10.300h4.800c1.100 0 1.600-.4 1.600-1.300s-.5-1.300-1.600-1.300h-4.800z" />
        <path fillRule="evenodd" d="M90.100 1.200h4.800c4 0 6.400 2.300 6.400 6.200v5.200c0 3.900-2.400 6.200-6.400 6.200h-4.800c-4 0-6.400-2.300-6.400-6.200V7.400c0-3.900 2.400-6.200 6.400-6.200zm.7 4.200c-1.500 0-2.100.6-2.100 2v5.200c0 1.400.6 2 2.100 2h3.400c1.500 0 2.100-.6 2.100-2V7.400c0-1.400-.6-2-2.100-2z" />
      </g>
    </svg>
  );
}
