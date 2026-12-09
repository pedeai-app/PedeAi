import 'reflect-metadata';

// Variáveis exigidas pelos módulos de config ao importar o app.
// Os testes deste pacote não tocam o banco, então a URL é apenas um placeholder.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.DATABASE_URL =
    process.env.DATABASE_URL || 'postgresql://test:test@localhost:5432/test_db';

// Os limitadores sensiveis guardam o contador no Postgres. Aqui nao ha banco:
// voltam para a memoria, e o teste de 429 do cadastro segue valendo.
process.env.RATE_LIMIT_STORE = 'memory';
