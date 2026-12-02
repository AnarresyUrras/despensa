# Vorratsmanager — primera versión

Aplicación web para inventario doméstico, congelador, ofertas y lista de la compra.

## Requisitos
- Node.js 20 o superior (incluye npm).
- Para sincronización entre dos personas: una cuenta gratuita de Supabase.

## 1. Probar localmente (sin nube)
1. Descomprime el ZIP.
2. Abre una terminal en la carpeta `vorratsmanager`.
3. Ejecuta:
   ```bash
   npm install
   npm run dev
   ```
4. Abre la dirección que aparece (normalmente http://localhost:5173).

Sin configurar Supabase, los datos se guardan en el navegador de ese ordenador. El indicador dirá **Modo local**. No se sincronizan con Frank todavía.

## 2. Activar sincronización compartida
1. Crea un proyecto en https://supabase.com/.
2. En Supabase abre **SQL Editor**, pega el contenido de `supabase/schema.sql` y ejecuta el script.
3. En **Project Settings → API** copia la Project URL y la clave pública `anon`/`publishable`.
4. Crea un archivo `.env` en la raíz (junto a package.json), copiando `.env.example`, y rellena:
   ```
   VITE_SUPABASE_URL=https://....
   VITE_SUPABASE_ANON_KEY=...
   ```
5. En Authentication → URL Configuration, configura la URL local `http://localhost:5173` como Site URL / Redirect URL.
6. Detén y vuelve a arrancar `npm run dev`.
7. Registra una cuenta desde la pantalla de acceso. Si Supabase exige confirmación, confirma el correo.
8. Crea el hogar. La aplicación mostrará un código de invitación.
9. Frank abre la misma aplicación, crea su cuenta e introduce ese código para unirse.

**Importante:** no compartas nunca la `service_role` key. La aplicación solo debe usar la clave pública anon/publishable.

## Datos incluidos
- 7 platos preparados y 28 raciones importadas del JSON que proporcionaste.
- 22 productos del catálogo de ofertas del HTML, con precios habituales, mejores precios y precios objetivo (−20 %).
- El stock actual de despensa se deja vacío deliberadamente: los datos de compras históricas no permiten saber qué queda hoy en casa.

## Funciones de esta primera versión
- Resumen.
- Despensa: paquetes/unidades cerradas y abiertas, ubicación y caducidad opcional.
- Congelador: platos, fecha, raciones, ubicación y caja; descontar o añadir raciones.
- Ofertas: comparar precio de oferta con precio habitual y objetivo; ver cuántas unidades están registradas.
- Lista de compra compartida.

## Límites conocidos de la primera versión
- Las fotografías y PDF de recetas no se han importado: el JSON solo contiene nombres de archivo y rutas locales antiguas. Hay que subir los archivos originales para incorporarlos.
- Los 200 litros del congelador son una capacidad orientativa; esta versión aún no calcula volumen ocupado por cada producto.
- La sincronización guarda un documento JSON por hogar. Para uso normal entre dos personas funciona como prototipo, pero si ambos editan exactamente a la vez puede prevalecer la última actualización. Más adelante podemos migrar a tablas independientes y control de conflictos.
- La importación inicial de productos se usa como catálogo de precios, no como stock: el número de veces comprado en ocho semanas no indica cuántas unidades quedan ahora.
- Las ofertas se introducen manualmente; no se extraen automáticamente de folletos.

## Comandos
- `npm run dev`: desarrollo local.
- `npm run build`: comprobar/compilar versión de producción.
