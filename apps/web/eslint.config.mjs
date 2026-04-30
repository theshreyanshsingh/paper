import coreWebVitals from 'eslint-config-next/core-web-vitals';

/** eslint-plugin-react-hooks v7 (via Next 16) flags common fetch/sync patterns; relax until refactors. */
const config = [
  ...coreWebVitals,
  {
    rules: {
      'react-hooks/error-boundaries': 'off',
      'react-hooks/set-state-in-effect': 'off',
    },
  },
];

export default config;
