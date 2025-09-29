// Universal Button Helpers - единое место для генерации кнопок
class ButtonHelpers {

    // Универсальная кнопка добавления в корзину
    static renderAddToCartButton(product, options = {}) {
        const {
            layout = 'default', // 'default', 'carousel', 'modal'
            className = 'add-to-cart',
            showIcon = true,
            customText = null
        } = options;

        // Создаем ProductVM если это сырые данные
        const vm = product instanceof ProductVM ? product : new ProductVM(product);
        const isOutOfStock = vm.is_out_of_stock;

        // Определяем текст кнопки
        let buttonText;
        if (customText) {
            buttonText = customText;
        } else if (isOutOfStock) {
            buttonText = showIcon ? '<i class="fas fa-exclamation-triangle"></i> Нет в наличии' : 'Нет в наличии';
        } else {
            switch (layout) {
                case 'carousel':
                    buttonText = showIcon ? '<i class="fas fa-cart-plus"></i> В корзину' : 'В корзину';
                    break;
                case 'modal':
                    buttonText = showIcon ? '<i class="fas fa-shopping-cart"></i> Добавить в корзину' : 'Добавить в корзину';
                    break;
                default:
                    buttonText = showIcon ? '<i class="fas fa-shopping-cart"></i> В корзину' : 'В корзину';
            }
        }

        // Определяем обработчик клика в зависимости от layout
        let clickHandler;
        if (layout === 'carousel') {
            clickHandler = `event.stopPropagation(); cart.addProduct('${vm.handle}', 1)`;
        } else {
            clickHandler = `event.stopPropagation(); window.catalogManager.addVariantToCartById('${vm.variant_id}', '${vm.product_handle}')`;
        }

        // Дополнительные классы и стили
        const classes = [className];
        if (isOutOfStock) classes.push('disabled');

        const styles = layout === 'carousel' ? 'position: relative; z-index: 10;' : '';

        // Получаем data-атрибуты
        const dataAttrs = vm.getDataAttributes();
        const dataAttrsString = Object.entries(dataAttrs)
            .map(([key, value]) => `${key}="${value}"`)
            .join(' ');

        return `
            <button class="${classes.join(' ')}"
                    onclick="${clickHandler}"
                    ${isOutOfStock ? 'disabled' : ''}
                    ${styles ? `style="${styles}"` : ''}
                    ${dataAttrsString}>
                ${buttonText}
            </button>
        `;
    }

    // Универсальная кнопка добавления в избранное
    static renderWishlistButton(product, options = {}) {
        const {
            className = 'wishlist-btn',
            showIcon = true,
            isInWishlist = false,
            size = 'normal' // 'small', 'normal', 'large'
        } = options;

        // Создаем ProductVM если это сырые данные
        const vm = product instanceof ProductVM ? product : new ProductVM(product);

        const iconClass = isInWishlist ? 'fas fa-heart' : 'far fa-heart';
        const text = isInWishlist ? 'Удалить из избранного' : 'В избранное';
        const clickAction = isInWishlist ? 'removeFromWishlist' : 'addToWishlist';

        // Получаем data-атрибуты
        const dataAttrs = vm.getDataAttributes();
        const dataAttrsString = Object.entries(dataAttrs)
            .map(([key, value]) => `${key}="${value}"`)
            .join(' ');

        const sizeClass = size !== 'normal' ? ` ${className}-${size}` : '';

        return `
            <button class="${className}${sizeClass} ${isInWishlist ? 'active' : ''}"
                    onclick="event.stopPropagation(); window.wishlistManager.${clickAction}('${vm.variant_id}')"
                    title="${text}"
                    ${dataAttrsString}>
                ${showIcon ? `<i class="${iconClass}"></i>` : ''}
                ${size === 'large' ? ` ${text}` : ''}
            </button>
        `;
    }

    // Универсальная кнопка быстрого просмотра
    static renderQuickViewButton(product, options = {}) {
        const {
            className = 'quick-view-btn',
            showIcon = true,
            text = 'Быстрый просмотр'
        } = options;

        // Создаем ProductVM если это сырые данные
        const vm = product instanceof ProductVM ? product : new ProductVM(product);

        // Получаем data-атрибуты
        const dataAttrs = vm.getDataAttributes();
        const dataAttrsString = Object.entries(dataAttrs)
            .map(([key, value]) => `${key}="${value}"`)
            .join(' ');

        return `
            <button class="${className}"
                    onclick="event.stopPropagation(); window.showProduct('${vm.handle}')"
                    title="${text}"
                    ${dataAttrsString}>
                ${showIcon ? '<i class="fas fa-eye"></i>' : ''}
                ${text}
            </button>
        `;
    }

    // Группа кнопок для товара
    static renderProductActions(product, options = {}) {
        const {
            showAddToCart = true,
            showWishlist = true,
            showQuickView = false,
            layout = 'default',
            containerClass = 'product-actions'
        } = options;

        const buttons = [];

        if (showAddToCart) {
            buttons.push(this.renderAddToCartButton(product, { layout }));
        }

        if (showWishlist) {
            buttons.push(this.renderWishlistButton(product));
        }

        if (showQuickView) {
            buttons.push(this.renderQuickViewButton(product));
        }

        return `
            <div class="${containerClass}">
                ${buttons.join('\n')}
            </div>
        `;
    }
}

// Export for use in modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = ButtonHelpers;
}

// Make globally available
window.ButtonHelpers = ButtonHelpers;