# Inventario Zarey v4 - con base de datos en la nube

Aplicación web estática para inventario por sedes, lista para GitHub Pages, pero ahora con sincronización en la nube usando Firebase Firestore.

## Qué cambió

- La app ya no depende únicamente del navegador donde se usa.
- El inventario se guarda en Firebase Firestore.
- Si actualizas una entrada desde un computador, el otro dispositivo verá el cambio al abrir la misma página.
- Se conserva una copia local de respaldo en el navegador por si Firebase no está configurado o no hay conexión.
- Sigue funcionando con GitHub Pages porque no necesita servidor propio.

## Archivos incluidos

- `index.html`
- `styles.css`
- `app.js`
- `README.md`
- `firestore.rules`

## Crear Firebase gratis

1. Entra a https://console.firebase.google.com/
2. Crea un proyecto nuevo.
3. Elige el plan Spark. Es el plan gratuito y no pide tarjeta para empezar.
4. En el proyecto, entra a Build > Firestore Database.
5. Crea una base de datos en modo producción.
6. Selecciona una región cercana.
7. Entra a Build > Authentication.
8. En Sign-in method, activa Anonymous.
9. En Firestore Database > Rules, pega el contenido del archivo `firestore.rules` y publica los cambios.

## Pegar la configuración en app.js

En Firebase:

1. Ve a Project settings.
2. Baja hasta Your apps.
3. Crea una app Web si todavía no existe.
4. Copia el objeto `firebaseConfig`.
5. En `app.js`, reemplaza esta parte:

```js
const firebaseConfig = {
  apiKey: 'PEGA_AQUI_TU_API_KEY',
  authDomain: 'PEGA_AQUI_TU_AUTH_DOMAIN',
  projectId: 'PEGA_AQUI_TU_PROJECT_ID',
  storageBucket: 'PEGA_AQUI_TU_STORAGE_BUCKET',
  messagingSenderId: 'PEGA_AQUI_TU_MESSAGING_SENDER_ID',
  appId: 'PEGA_AQUI_TU_APP_ID'
};
```

por la configuración real que te muestra Firebase.

## Subir a GitHub Pages

1. Entra a tu repositorio de GitHub.
2. Sube y reemplaza estos archivos:
   - `index.html`
   - `styles.css`
   - `app.js`
   - `README.md`
   - `firestore.rules`
3. Confirma los cambios con Commit changes.
4. Abre tu página publicada de GitHub Pages.
5. Si no ves cambios, presiona Ctrl + F5.

## Nota importante de seguridad

Esta versión usa acceso anónimo para que sea fácil de manejar y no tengas que crear usuarios. Eso significa que cualquier persona que tenga el enlace de la app podría entrar y modificar el inventario.

Para una versión más segura, lo ideal sería crear inicio de sesión con correo y contraseña para cada sede o empleado.

## Formato de Excel para importar

Columnas aceptadas:

- Sede
- Tipo: ENTRADA, SALIDA o SET
- Referencia
- Descripcion
- Talla
- Color
- Cantidad

SET deja la cantidad exacta. ENTRADA suma. SALIDA resta.
