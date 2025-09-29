// Universal Product Modal Manager
class UniversalProductModal {
    static showProduct(productHandle) {
        // Приоритет использования логики: ultra-catalog -> products -> console error
        if (window.ultraCatalog && window.ultraCatalog.showProductModal) {
            return window.ultraCatalog.showProductModal(productHandle);
        } else if (window.products && window.products.showProductDetails) {
            return window.products.showProductDetails(productHandle);
        } else {
            console.error('No product modal handler available for handle:', productHandle);
            console.log('Available handlers:', {
                ultraCatalog: !!window.ultraCatalog,
                products: !!window.products
            });
        }
    }
}

// Глобальная функция для показа товара
window.showProduct = function(productHandle) {
    return UniversalProductModal.showProduct(productHandle);
};

// Экспорт для использования в модулях
if (typeof module !== 'undefined' && module.exports) {
    module.exports = UniversalProductModal;
}