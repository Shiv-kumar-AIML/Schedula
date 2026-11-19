import path from 'path';
import swaggerJsdoc from 'swagger-jsdoc';

const swaggerSpec = swaggerJsdoc({
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'Skedula API',
      version: '0.1.0',
      description: 'Skedula API gateway. Every /api/app route accepts either the web session cookie or the ai-service internal key with X-User-Id + X-Organization-Id.',
    },
  },
  // Both the TS sources (dev) and the compiled JS (production image).
  apis: [path.join(__dirname, 'routes/**/*.ts'), path.join(__dirname, 'routes/**/*.js')],
});

export default swaggerSpec;
