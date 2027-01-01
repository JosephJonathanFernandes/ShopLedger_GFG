// ShopLedger lint rules: CommonJS codebase, browser script is legacy-style.
// Kept intentionally permissive (no-unused-vars is a warning) so lint catches
// syntax/undef issues without forcing a rewrite.
module.exports = [
  {
    files: ['lib/**/*.js', 'routes/**/*.js', 'server.js', 'config.js', 'test/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        process: 'readonly',
        console: 'readonly',
        Buffer: 'readonly',
        __dirname: 'readonly',
        __filename: 'readonly',
        module: 'writable',
        require: 'readonly',
        exports: 'writable',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        structuredClone: 'readonly',
        fetch: 'readonly',
        AbortController: 'readonly',
        Map: 'readonly',
        Set: 'readonly',
        Promise: 'readonly',
        URL: 'readonly'
      }
    },
    rules: {
      'no-undef': 'error',
      'no-constant-condition': 'error',
      'no-dupe-keys': 'error',
      'no-dupe-args': 'error',
      'no-func-assign': 'error',
      'no-unreachable': 'warn',
      'no-unused-vars': ['warn', { args: 'after-used', vars: 'all', caughtErrors: 'none' }],
      'eqeqeq': ['warn', 'always', { null: 'ignore' }],
      'no-var': 'off',
      'prefer-const': 'off'
    }
  },
  {
    files: ['public/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: {
        window: 'readonly',
        document: 'readonly',
        navigator: 'readonly',
        location: 'readonly',
        localStorage: 'readonly',
        sessionStorage: 'readonly',
        prompt: 'readonly',
        alert: 'readonly',
        confirm: 'readonly',
        XMLHttpRequest: 'readonly',
        FileReader: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        console: 'readonly',
        crypto: 'readonly'
      }
    },
    rules: {
      'no-undef': 'error',
      'no-constant-condition': 'error',
      'no-dupe-keys': 'error',
      'no-unreachable': 'warn',
      'no-unused-vars': 'warn'
    }
  },
  {
    ignores: ['node_modules/**', 'data/**']
  }
];
