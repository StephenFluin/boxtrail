import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    {
        ignores: [
            'build/**',
            'build-node/**',
            'dev-lib/**',
            'docs/**',
            'src/generated/**',
            'src/grammar/.antlr/**',
            'src/tests/boxtrail_test_data/**',
            'tmp/**',
        ],
    },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: { ...globals.browser, ...globals.es2021, ...globals.node },
        },
        rules: {
            'linebreak-style': ['error', 'unix'],
            semi: ['error', 'always'],
            // Newer recommended rules that existing code doesn't meet yet.
            'no-useless-assignment': 'warn',
            '@typescript-eslint/no-unused-expressions': 'warn',
            '@typescript-eslint/no-empty-object-type': 'warn',
            '@typescript-eslint/no-unused-vars': [
                'error',
                { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
            ],
        },
    },
    {
        // Build scripts and configs are CommonJS.
        files: ['**/*.js'],
        languageOptions: { sourceType: 'commonjs' },
        rules: { '@typescript-eslint/no-require-imports': 'off' },
    },
);
