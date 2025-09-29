/**
 * UI Components Library
 * Unified components for product cards, loaders, and other reusable UI elements
 */

class UIComponents {
    /**
     * Create a unified product card HTML
     * @param {Object} product - Product data
     * @param {Object} options - Display options
     * @returns {string} HTML string
     */
    static createProductCard(product, options = {}) {
        const {
            showBadge = true,
            showWishlist = true,
            showSpecs = true,
            onCardClick = null,
            onWishlistClick = null,
            onAddToCart = null
        } = options;

        // Extract product data with fallbacks
        const variantId = product.variant_id || product.id;
        const handle = product.handle || '';
        const name = product.display_name || product.product_name || product.name || 'Товар';
        const brand = product.brand || 'TechMarket';
        const imageUrl = product.image_url || (product.image_urls && product.image_urls[0]) || null;
        const price = product.price || product.our_price || product.min_price_rub || 0;
        const stock = product.stock || product.total_stock || product.total_available || product.available || 0;
        const isOutOfStock = stock <= 0;
        const badge = product.badge || (product.is_popular ? 'popular' : null);
        const isInWishlist = product.is_in_wishlist || false;

        // Build specifications array
        const specs = [];
        if (showSpecs && product.specifications) {
            product.specifications
                .filter(spec => spec !== null)
                .filter(spec => !spec.startsWith('Память:') &&
                               !spec.startsWith('Цвета:') &&
                               !spec.startsWith('SIM:') &&
                               !spec.startsWith('Цвет:'))
                .slice(0, 2)
                .forEach(spec => specs.push(spec));
        }

        // Build card HTML
        const cardClickAttr = onCardClick ? `onclick="${onCardClick}('${handle}')"` : '';
        const wishlistClickAttr = onWishlistClick ?
            `onclick="event.stopPropagation(); ${onWishlistClick}(${variantId})"` : '';
        const cartClickAttr = onAddToCart ?
            `onclick="event.stopPropagation(); ${onAddToCart}(${variantId})"` : '';

        return `
            <div class="product-card" data-product="${handle}" data-variant-id="${variantId}" ${cardClickAttr}>
                <div class="product-image">
                    ${imageUrl ?
                        `<img src="${imageUrl}" alt="${name}" loading="lazy">` :
                        `<div class="placeholder"><i class="fas fa-mobile-alt"></i></div>`
                    }
                    ${showWishlist ? `
                        <button class="wishlist-btn ${isInWishlist ? 'active' : ''}"
                                ${wishlistClickAttr}
                                data-variant-id="${variantId}">
                            <i class="fas fa-heart"></i>
                        </button>
                    ` : ''}
                    ${showBadge && badge ? this.createBadge(badge) : ''}
                </div>
                <div class="product-info">
                    <div class="product-brand">${brand}</div>
                    <h3 class="product-name" title="${name}">${name}</h3>
                    ${specs.length > 0 ? `
                        <div class="product-specs">
                            ${specs.map(spec => `<div class="spec-item">${spec}</div>`).join('')}
                        </div>
                    ` : ''}
                    <div class="product-footer">
                        <div class="product-price">${this.formatPriceWithCommission(price)}</div>
                        <button class="add-to-cart"
                                ${cartClickAttr}
                                ${isOutOfStock ? 'disabled' : ''}>
                            <i class="fas fa-${isOutOfStock ? 'exclamation-triangle' : 'shopping-cart'}"></i>
                            ${isOutOfStock ? 'Нет в наличии' : ''}
                        </button>
                    </div>
                </div>
            </div>
        `;
    }

    /**
     * Create badge HTML
     */
    static createBadge(badge) {
        const badges = {
            'popular': { text: 'ПОПУЛЯРНО', icon: 'fa-fire', gradient: 'linear-gradient(135deg, #ff6b6b 0%, #ee5a24 100%)' },
            'new': { text: 'НОВИНКА', icon: 'fa-star', gradient: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)' },
            'sale': { text: 'СКИДКА', icon: 'fa-percentage', gradient: 'linear-gradient(135deg, #f093fb 0%, #f5576c 100%)' },
            'ultra': { text: 'ULTRA', icon: 'fa-bolt', gradient: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)' }
        };

        const badgeData = badges[badge] || badges['popular'];
        return `
            <div class="product-badge" style="background: ${badgeData.gradient}">
                <i class="fas ${badgeData.icon}"></i> ${badgeData.text}
            </div>
        `;
    }

    /**
     * Format price with commission info
     */
    static formatPriceWithCommission(price, commissionPercent = 0.03) {
        const commission = Math.round(price * commissionPercent);
        const priceFormatted = this.formatPrice(price);
        const commissionFormatted = this.formatPrice(commission);

        return `
            <div class="price-with-commission">
                <div class="main-price">${priceFormatted}</div>
                <div class="commission-info">+ ${commissionFormatted}</div>
            </div>
        `;
    }

    /**
     * Format price in rubles
     */
    static formatPrice(price) {
        return price.toLocaleString('ru-RU') + ' ₽';
    }

    /**
     * Create loading spinner
     */
    static createLoadingSpinner(text = 'Загрузка...') {
        return `
            <div class="loading-spinner">
                <i class="fas fa-spinner fa-spin"></i>
                <span>${text}</span>
            </div>
        `;
    }

    /**
     * Create error message
     */
    static createErrorMessage(message, onRetry = null) {
        const retryButton = onRetry ?
            `<button class="btn btn-primary" onclick="${onRetry}">Попробовать снова</button>` : '';

        return `
            <div class="error-message">
                <i class="fas fa-exclamation-triangle"></i>
                <p>${message}</p>
                ${retryButton}
            </div>
        `;
    }

    /**
     * Create empty state message
     */
    static createEmptyState(icon, title, subtitle = '') {
        return `
            <div class="empty-state">
                <i class="fas fa-${icon}"></i>
                <h3>${title}</h3>
                ${subtitle ? `<p>${subtitle}</p>` : ''}
            </div>
        `;
    }

    /**
     * Create no products message
     */
    static createNoProducts() {
        return this.createEmptyState('search', 'Товары не найдены', 'Попробуйте изменить параметры поиска');
    }

    /**
     * Create product grid
     */
    static createProductGrid(products, options = {}) {
        if (!products || products.length === 0) {
            return this.createNoProducts();
        }

        const productsHTML = products.map(product => this.createProductCard(product, options)).join('');
        return productsHTML;
    }

    /**
     * Animate product cards with fade-in effect
     */
    static animateCards(container) {
        const cards = container.querySelectorAll('.product-card');
        cards.forEach((card, index) => {
            setTimeout(() => {
                card.classList.add('fade-in');
            }, index * 50);
        });
    }

    /**
     * Create variant selector buttons
     */
    static createVariantSelector(label, values, currentValue, type, onSelect) {
        if (!values || values.length <= 1) return '';

        return `
            <div class="variant-selector">
                <label>${label}:</label>
                <div class="variant-buttons" data-type="${type}">
                    ${values.map(value => `
                        <button class="variant-btn ${currentValue === value ? 'selected' : ''}"
                                data-value="${value}"
                                data-type="${type}"
                                onclick="${onSelect}(this)">
                            ${value}
                        </button>
                    `).join('')}
                </div>
            </div>
        `;
    }

    /**
     * Create product modal content
     */
    static createProductModal(product, options = {}) {
        const {
            onAddToCart = null,
            onRemoveFromWishlist = null,
            onVariantSelect = null
        } = options;

        const price = product.price || product.min_price_rub || 0;
        const stock = product.stock || product.total_stock || 0;
        const isOutOfStock = stock <= 0;
        const imageUrl = product.image_url || (product.image_urls && product.image_urls[0]) || null;
        const name = product.display_name || product.product_name || product.name || 'Товар';
        const brand = product.brand || 'TechMarket';

        // Variant selectors
        let variantSelectorsHTML = '';
        if (product.all_variants && product.all_variants.length > 1) {
            variantSelectorsHTML = '<div class="variant-selectors"><h4>Выберите конфигурацию:</h4>';

            if (product.memories && product.memories.length > 1) {
                variantSelectorsHTML += this.createVariantSelector(
                    'Память',
                    product.memories,
                    product.current_variant?.memory,
                    'memory',
                    onVariantSelect
                );
            }

            if (product.colors && product.colors.length > 1) {
                variantSelectorsHTML += this.createVariantSelector(
                    'Цвет',
                    product.colors,
                    product.current_variant?.color,
                    'color',
                    onVariantSelect
                );
            }

            if (product.sim_types && product.sim_types.length > 1) {
                variantSelectorsHTML += this.createVariantSelector(
                    'SIM',
                    product.sim_types,
                    product.current_variant?.sim_type,
                    'sim_type',
                    onVariantSelect
                );
            }

            variantSelectorsHTML += '</div>';
        }

        // Specifications
        let specsHTML = '';
        if (product.specifications && product.specifications.length > 0) {
            specsHTML = product.specifications
                .filter(spec => spec !== null)
                .filter(spec => !spec.startsWith('Память:') &&
                               !spec.startsWith('Цвета:') &&
                               !spec.startsWith('SIM:') &&
                               !spec.startsWith('Цвет:'))
                .map(spec => `<div class="spec-item-large">${spec}</div>`)
                .join('');
        } else {
            specsHTML = '<div class="spec-item-large">Характеристики не указаны</div>';
        }

        return `
            <div class="product-modal-content">
                <div class="product-modal-image">
                    ${imageUrl ?
                        `<img src="${imageUrl}" alt="${name}">` :
                        `<div class="placeholder"><i class="fas fa-mobile-alt"></i></div>`
                    }
                </div>
                <div class="product-modal-info">
                    <div class="product-brand-large">${brand}</div>
                    <div class="product-price-large">${this.formatPriceWithCommission(price)}</div>
                    ${variantSelectorsHTML}
                    <div class="product-specifications">
                        <h4>Характеристики:</h4>
                        ${specsHTML}
                        <div class="spec-item-large" id="modalAvailability">В наличии: ${stock} шт.</div>
                    </div>
                    <div class="modal-actions">
                        <button class="btn btn-primary btn-large"
                                id="modalAddToCart"
                                ${onAddToCart ? `onclick="${onAddToCart}(${product.variant_id})"` : ''}
                                ${isOutOfStock ? 'disabled' : ''}>
                            <i class="fas fa-shopping-cart"></i> ${isOutOfStock ? 'Нет в наличии' : 'Добавить в корзину'}
                        </button>
                        ${onRemoveFromWishlist ? `
                            <button class="btn btn-outline btn-large"
                                    onclick="${onRemoveFromWishlist}(${product.variant_id})">
                                <i class="fas fa-heart-broken"></i> Удалить из избранного
                            </button>
                        ` : ''}
                    </div>
                </div>
            </div>
        `;
    }
}

// Export to window
window.UIComponents = UIComponents;