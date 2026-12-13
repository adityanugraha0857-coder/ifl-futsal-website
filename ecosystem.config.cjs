module.exports = {
  apps: [
    {
      name: 'ifl-futsal-website',
      script: 'server.js',
      instances: 1,
      exec_mode: 'fork',
      cwd: __dirname,
      env_production: {
        NODE_ENV: 'production',
        PORT: 3000,
        APP_BASE_URL: 'https://iflevent.id'
      }
    }
  ]
};
