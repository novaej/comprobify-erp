# Configurar tu empresa

Todo esto está en **Empresa**, en el menú lateral. Lo ven el propietario y los administradores.

## Datos tributarios

**Editar los datos tributarios** cambia la razón social, el nombre comercial, la dirección, la obligación de llevar contabilidad, el régimen (por ejemplo **RIMPE Emprendedor**) y el **Correo de contacto**. Estos datos salen en tus comprobantes nuevos; los ya autorizados no cambian.

El **Correo de contacto** es a donde llegan las respuestas de tus clientes y proveedores: los correos que Comprobify envía por ti (la factura al comprador, la orden de compra al proveedor) salen de una dirección que no recibe mensajes, y piden escribir a este correo.

## Logo

En **Logo**, elige una imagen PNG, JPEG o GIF de hasta 500 KB y pulsa **Subir logo**. Sale en el RIDE de tus comprobantes y en tus órdenes de compra, si tu plan incluye el módulo **Marca**.

## Firma electrónica

La tarjeta **Firma electrónica** muestra hasta cuándo es válida tu firma. Comprobify te avisa por correo y en la aplicación cuando está por vencer. Para renovarla, sube el archivo `.p12` nuevo con su contraseña: debe ser del mismo RUC. La firma nueva sirve para la empresa real y para su copia de pruebas.

## Establecimientos y puntos de emisión

- **Agregar establecimiento** crea una sucursal, con su código de tres dígitos (por ejemplo `002` Norte), y su primer punto de emisión.
- **Agregar punto** crea otro punto de emisión dentro de un establecimiento.

Cada establecimiento tiene su propio almacén para el [inventario](inventario). Tu plan fija cuántos establecimientos y puntos puedes tener; si llegaste al límite, el botón te lleva a **Plan**.

### Tipos de comprobante por punto

Cada punto de emisión tiene sus **Tipos de comprobante**: los que puede emitir. Al principio solo **Factura**. Cuando tu plan incluye notas de crédito o guías de remisión, actívalas aquí en cada punto que las vaya a emitir: un plan nuevo no las activa solo. Un tipo desactivado deja de emitirse en ese punto, también por la API, y al activarlo de nuevo sigue con su numeración.

## Numeración

**Numeración** muestra el siguiente número de cada tipo de comprobante en cada punto de emisión, de la empresa que estás usando (Producción o Pruebas). Puedes subirlo, por ejemplo para continuar la numeración de otro sistema, pero nunca bajarlo: un número que ya pasó no se vuelve a usar.

## Inventario

**Permitir existencias negativas** deja facturar un producto aunque el sistema no tenga existencias suficientes. Viene desactivado. Actívalo solo si registras tus compras después de vender.

## Sesiones

En **Sesiones** eliges cuánto tiempo puede quedar una sesión sin actividad antes de cerrarse, para todas las personas de tu empresa y de su copia de pruebas. Escribir o hacer clic cuenta como actividad; tener una página abierta, no. Una sesión dura como máximo 7 días.
