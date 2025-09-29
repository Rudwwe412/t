// Universal Product Card Component - UPDATED to use unified utilities
class ProductCard {
    static createCard(product, options = {}) {
        const {
            showCommission = true,
            showAddToCart = true,
            layout = 'grid', // 'grid', 'list', 'carousel'
            onClick = null
        } = options;

        // Create ProductVM instance for unified data handling
        const vm = new ProductVM(product);

        // Calculate image container classes
        const imageContainerClass = layout === 'carousel' ? 'carousel-item-image' : 'product-image';

        // Handle click event
        const clickHandler = onClick || `window.showProduct('${vm.handle}')`;
        const clickAttribute = typeof clickHandler === 'string' ?
            `onclick="${clickHandler}"` :
            `data-product-handle="${vm.handle}"`;

        // Image HTML
        const imageHtml = vm.image_url ?
            `<img src="${vm.image_url}" alt="${HTMLUtils.escapeHtml(vm.name)}" loading="lazy" />` :
            `<div class="placeholder"><i class="fas fa-mobile-alt"></i></div>`;

        // Price HTML
        const priceHtml = showCommission ? `
            <div class="price-with-commission">
                <div class="main-price">${vm.getFormattedPrice()}</div>
                <div class="commission-info">+ комиссия ${vm.getFormattedCommission()}</div>
            </div>
        ` : `
            <span class="price">${vm.getFormattedPrice()}</span>
        `;

        // Add to cart button using unified helper
        const addToCartHtml = showAddToCart ?
            ButtonHelpers.renderAddToCartButton(vm, { layout }) : '';

        // Get data attributes for event delegation
        const dataAttrs = vm.getDataAttributes();
        const dataAttrsString = Object.entries(dataAttrs)
            .map(([key, value]) => `${key}="${value}"`)
            .join(' ');

        // Layout-specific HTML
        if (layout === 'carousel') {
            return `
                <div class="carousel-item" ${dataAttrsString} style="cursor: pointer; user-select: none;">
                    <div class="${imageContainerClass}">
                        ${imageHtml}
                    </div>
                    <h4>${HTMLUtils.escapeHtml(vm.name)}</h4>
                    <div class="carousel-pricing">
                        <div class="main-price">${vm.getFormattedPrice()}</div>
                        ${showCommission ? `<div class="commission-line">+ комиссия ${vm.getFormattedCommission()}</div>` : ''}
                    </div>
                    ${addToCartHtml}
                </div>
            `;
        }

        if (layout === 'list') {
            return `
                <div class="product-card list-view" ${dataAttrsString}>
                    <div class="${imageContainerClass}">
                        ${imageHtml}
                        ${vm.is_out_of_stock ? '<div class="out-of-stock-badge">Нет в наличии</div>' : ''}
                    </div>
                    <div class="product-info">
                        <h3 class="product-name">${HTMLUtils.escapeHtml(vm.name)}</h3>
                        <p class="product-description">${HTMLUtils.escapeHtml(vm.description)}</p>
                        <div class="product-price">
                            ${priceHtml}
                        </div>
                        <div class="product-actions">
                            ${addToCartHtml}
                        </div>
                    </div>
                </div>
            `;
        }

        // Default grid layout
        return `
            <div class="product-card" ${dataAttrsString}>
                <div class="${imageContainerClass}">
                    ${imageHtml}
                    ${vm.is_out_of_stock ? '<div class="out-of-stock-badge">Нет в наличии</div>' : ''}
                </div>
                <div class="product-info">
                    <h3 class="product-name">${HTMLUtils.escapeHtml(vm.name)}</h3>
                    <p class="product-description">${HTMLUtils.escapeHtml(vm.description)}</p>
                    <div class="product-price">
                        ${priceHtml}
                    </div>
                    <div class="product-actions">
                        ${addToCartHtml}
                    </div>
                </div>
            </div>
        `;
    }

    // Setup universal event handlers (DEPRECATED - now handled by EventManager)
    static setupEventHandlers(container) {
        // This method is deprecated as event handling is now managed globally
        // by EventManager through event delegation. No need to set up handlers
        // on individual containers anymore.
        console.warn('ProductCard.setupEventHandlers is deprecated. Events are handled by EventManager.');
    }
}

// Make it globally available
window.ProductCard = ProductCard;